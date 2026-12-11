// 사이드 기능: 점심·저녁 식당 / 카페 추천 — 아키네이터 스타일 스텝별 카드 흐름 + 반경 드래그 + 문법 일치 시 자동 시작.

import { DISTRICTS, findDistrict } from '../data/districts.js';
import { DEMO_RESTAURANT_POOL, DEMO_CAFE_POOL } from '../data/demo-picks.js';
import { PICK_OPTIONS, buildPickPrompt } from '../ai/pick-prompt.js';
import { parsePickResponse } from '../ai/pick-parser.js';
import { selectNextQuestion } from '../ai/akinator-engine.js';
import { generateWithByok } from '../ai/byok-client.js';
import { resolveAreaCenter } from '../geo/geocoder.js';
import { radiusToZoom } from './home-view.js';
import { isCoord } from '../geo/routing.js';
import { triggerLayerEnter, getStepTransitionClass } from './transitions.js';

const RECOMMENDED_DISTRICTS = DISTRICTS.slice(0, 3);

function formatRadius(meters) {
  const m = Number(meters) || 800;
  const walkMin = Math.max(1, Math.round((m * 1.32) / 67));
  const distText = m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${m}m`;
  return `${distText} · 도보 약 ${walkMin}분`;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'disabled') node.disabled = Boolean(v);
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function createPickView({ rootEl, store, mapController, onPoolReady, onToast }) {
  let pasteDraft = '';
  let areaQuery = '';
  let customLike = '';
  let customDislike = '';
  let promptCopied = false;
  let generating = false;
  let showRemainingList = false;
  let parseHint = '';
  let autoParseTimer = 0;

  async function resolveArea(query) {
    const q = query.trim();
    if (!q) return;
    const hit = findDistrict(q);
    if (hit) {
      store.patchPick({ areaId: hit.id, areaName: hit.name, center: { ...hit.center } });
      mapController.flyTo(hit.center, radiusToZoom(store.getState().pick.radiusMeters), 22);
      return;
    }
    const hitCoord = await resolveAreaCenter(q, {
      kakaoWorkerUrl: store.getState().settings?.kakaoWorkerUrl,
    });
    if (hitCoord) {
      const center = { lat: Number(hitCoord.lat), lng: Number(hitCoord.lng) };
      store.patchPick({ areaId: 'custom', areaName: q, center });
      mapController.flyTo(center, radiusToZoom(store.getState().pick.radiusMeters), 22);
      return;
    }
    store.patchPick({ areaId: 'custom', areaName: q });
  }

  async function applyPastedPool(rawText) {
    const p = store.getState().pick;
    const parsed = parsePickResponse(rawText, {
      kind: p.kind,
      area: p.areaName,
      center: p.center,
      radiusMeters: p.radiusMeters,
      mealTime: p.mealTime,
    });
    promptCopied = false;
    pasteDraft = '';
    parseHint = '';
    showRemainingList = false;
    await onPoolReady(parsed);
  }

  function scheduleAutoParse(raw) {
    clearTimeout(autoParseTimer);
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) {
      parseHint = '';
      updateHintEl();
      return;
    }
    autoParseTimer = setTimeout(async () => {
      try {
        const p = store.getState().pick;
        parsePickResponse(trimmed, {
          kind: p.kind,
          area: p.areaName,
          center: p.center,
          radiusMeters: p.radiusMeters,
          mealTime: p.mealTime,
        });
        await applyPastedPool(trimmed);
        onToast('답변을 인식해서 아키네이터를 바로 시작했어요!');
      } catch (err) {
        parseHint = err?.message || '아직 답변이 완성되지 않았어요. 다시 복사해 주세요.';
        updateHintEl();
      }
    }, 180);
  }

  function updateHintEl() {
    const node = rootEl.querySelector('.auto-parse-hint');
    if (node) {
      node.textContent = parseHint || '답변을 붙여넣으면 문법이 맞을 때 자동으로 아키네이터가 시작돼요.';
      node.classList.toggle('is-warn', Boolean(parseHint));
    }
  }

  function renderTopBar(p) {
    return el(
      'div',
      { class: 'pick-top-bar' },
      el('button', {
        class: 'btn-secondary pick-back-btn',
        type: 'button',
        text: '← 홈',
        onClick: () => store.openHome(),
      }),
      el(
        'div',
        { class: 'pick-kind-seg', role: 'tablist' },
        el('button', {
          class: 'pick-kind-btn' + (p.kind === 'restaurant' ? ' is-on' : ''),
          type: 'button',
          text: '🍽️ 식당',
          onClick: () => {
            promptCopied = false;
            parseHint = '';
            showRemainingList = false;
            store.setPickKind('restaurant');
          },
        }),
        el('button', {
          class: 'pick-kind-btn' + (p.kind === 'cafe' ? ' is-on' : ''),
          type: 'button',
          text: '☕ 카페',
          onClick: () => {
            promptCopied = false;
            parseHint = '';
            showRemainingList = false;
            store.setPickKind('cafe');
          },
        })
      )
    );
  }

  function renderSetupProgress(step) {
    return el(
      'div',
      { class: 'wiz-top', style: 'margin-bottom:10px;' },
      el(
        'div',
        { class: 'wiz-progress', role: 'progressbar', 'aria-valuenow': step, 'aria-valuemax': 5 },
        ...Array.from({ length: 5 }, (_, i) => el('div', { class: 'wiz-seg' + (i < step ? ' is-on' : '') }))
      ),
      el('span', { class: 'wiz-step-num', text: `${step} / 5` })
    );
  }

  function renderSetupStep1(p, cfg) {
    return el(
      'div',
      { class: 'pick-body' },
      renderSetupProgress(1),
      el('div', { class: 'wiz-kicker', text: p.kind === 'cafe' ? 'CAFE · STEP 1' : 'FOOD · STEP 1' }),
      el('h2', { class: 'akin-question', text: p.kind === 'cafe' ? '어떤 느낌의 카페를 찾고 있어?' : '언제 먹을 식당을 찾을까?' }),
      el(
        'div',
        { class: 'akin-opt-grid' },
        ...cfg.subSlots.map((slot) =>
          el('button', {
            class: 'akin-opt-card' + (p.mealTime === slot ? ' is-selected' : ''),
            type: 'button',
            text: slot,
            onClick: () => {
              store.patchPick({ mealTime: slot });
              setTimeout(() => store.setPickSetupStep(2), 110);
            },
          })
        )
      ),
      el(
        'div',
        { class: 'pick-demo-bar' },
        el('button', {
          class: 'btn-secondary',
          style: 'width:100%;',
          type: 'button',
          text: p.kind === 'cafe' ? '✨ [예시] 성수 카페 12곳으로 바로 체험' : '✨ [예시] 성수 식당 12곳으로 바로 체험',
          onClick: () => {
            showRemainingList = false;
            const sample = p.kind === 'cafe' ? DEMO_CAFE_POOL : DEMO_RESTAURANT_POOL;
            store.startPickAkinator(sample);
            mapController.fitPoints(sample.candidates);
          },
        })
      )
    );
  }

  function renderSetupStep2(p) {
    const radiusLabelEl = el('strong', { class: 'radius-val-pill', text: formatRadius(p.radiusMeters) });

    const rangeInput = el('input', {
      class: 'radius-range',
      type: 'range',
      min: '300',
      max: '2000',
      step: '100',
      value: String(p.radiusMeters || 800),
      'aria-label': '탐색 반경 조절',
      onInput: (e) => {
        const val = Number(e.target.value);
        radiusLabelEl.textContent = formatRadius(val);
        mapController.updateRadiusCircle(p.center, val);
      },
      onChange: (e) => {
        const val = Number(e.target.value);
        store.patchPick({ radiusMeters: val });
        mapController.flyTo(p.center, radiusToZoom(val), 22);
      },
    });

    const activeLabel = areaQuery.trim() && !findDistrict(areaQuery) ? areaQuery.trim() : p.areaName;

    return el(
      'div',
      { class: 'pick-body' },
      renderSetupProgress(2),
      el('div', { class: 'wiz-kicker', text: 'STEP 2 · LOCATION & RADIUS' }),
      el('h2', { class: 'akin-question', text: '어디 주변에서 몇 m 안으로 찾을까?' }),
      el(
        'div',
        { class: 'wiz-input-row', style: 'margin-bottom:8px;' },
        el('input', {
          class: 'wiz-input',
          type: 'text',
          placeholder: '지역·역 직접 입력 (예: 청주 율량동, 판교)',
          value: areaQuery,
          onInput: (e) => { areaQuery = e.target.value; },
          onKeydown: (e) => { if (e.key === 'Enter') resolveArea(areaQuery); },
        }),
        el('button', { class: 'btn-secondary', type: 'button', text: '이동', onClick: () => resolveArea(areaQuery) }),
        el('button', {
          class: 'btn-secondary',
          type: 'button',
          text: 'GPS',
          onClick: () => {
            if (!navigator.geolocation) return onToast('위치 기능을 지원하지 않아요.');
            navigator.geolocation.getCurrentPosition(
              (pos) => {
                const center = { lat: pos.coords.latitude, lng: pos.coords.longitude };
                areaQuery = '내 주변';
                store.patchPick({ areaId: 'gps', areaName: '내 주변', center });
                mapController.flyTo(center, radiusToZoom(p.radiusMeters), 22);
                onToast('현재 위치 기준으로 반경을 맞췄어요.');
              },
              () => onToast('위치 권한이 거절되어 현재 상권을 유지했어요.')
            );
          },
        })
      ),
      el(
        'div',
        { class: 'chip-grid', style: 'margin-bottom:12px;' },
        ...RECOMMENDED_DISTRICTS.map((d) =>
          el('button', {
            class: 'chip-btn chip-sm' + (p.areaId === d.id ? ' is-selected' : ''),
            type: 'button',
            text: d.name,
            onClick: () => {
              areaQuery = d.name;
              store.patchPick({ areaId: d.id, areaName: d.name, center: { ...d.center } });
              mapController.flyTo(d.center, radiusToZoom(p.radiusMeters), 22);
            },
          })
        )
      ),
      el(
        'div',
        { class: 'radius-slider-box' },
        el('div', { class: 'radius-slider-head' }, el('span', { text: '반경 드래그 조절' }), radiusLabelEl),
        rangeInput,
        el('div', { class: 'radius-scale' }, el('span', { text: '300m' }), el('span', { text: '1km' }), el('span', { text: '2km' }))
      ),
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setPickSetupStep(1) }),
        el('button', {
          class: 'btn-primary',
          type: 'button',
          text: `${activeLabel} 다음 →`,
          onClick: async () => {
            if (areaQuery.trim() && areaQuery.trim() !== p.areaName) await resolveArea(areaQuery);
            store.setPickSetupStep(3);
          },
        })
      )
    );
  }

  function renderSetupStep3(p, cfg) {
    const likes = p.likes || [];
    const allLikes = [...new Set([...cfg.likes, ...likes])];

    const toggleLike = (tag) => {
      const next = likes.includes(tag) ? likes.filter((x) => x !== tag) : [...likes, tag];
      store.patchPick({ likes: next });
    };

    const addCustomLike = () => {
      const v = customLike.trim();
      if (!v) return;
      if (!likes.includes(v)) store.patchPick({ likes: [...likes, v] });
      customLike = '';
    };

    return el(
      'div',
      { class: 'pick-body' },
      renderSetupProgress(3),
      el('div', { class: 'wiz-kicker', text: 'STEP 3 · LIKES' }),
      el('h2', { class: 'akin-question', text: '끌리는 취향을 골라줘 (복수 선택)' }),
      el(
        'div',
        { class: 'akin-opt-grid' },
        ...allLikes.map((tag) =>
          el('button', {
            class: 'akin-opt-card' + (likes.includes(tag) ? ' is-selected' : ''),
            type: 'button',
            text: tag,
            onClick: () => toggleLike(tag),
          })
        )
      ),
      el(
        'div',
        { class: 'wiz-input-row', style: 'margin-top:10px;margin-bottom:0;' },
        el('input', {
          class: 'wiz-input',
          type: 'text',
          placeholder: '직접 추가 (예: 솥밥, 루프탑)',
          value: customLike,
          onInput: (e) => { customLike = e.target.value; },
          onKeydown: (e) => { if (e.key === 'Enter') addCustomLike(); },
        }),
        el('button', { class: 'btn-secondary', type: 'button', text: '+ 추가', onClick: addCustomLike })
      ),
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setPickSetupStep(2) }),
        el('button', {
          class: 'btn-primary',
          type: 'button',
          text: likes.length ? `${likes.length}개 선택 · 다음 →` : '상관없어 · 다음 →',
          onClick: () => store.setPickSetupStep(4),
        })
      )
    );
  }

  function renderSetupStep4(p, cfg) {
    const dislikes = p.dislikes || [];
    const allDislikes = [...new Set([...cfg.dislikes, ...dislikes])];

    const toggleDislike = (tag) => {
      const next = dislikes.includes(tag) ? dislikes.filter((x) => x !== tag) : [...dislikes, tag];
      store.patchPick({ dislikes: next });
    };

    const addCustomDislike = () => {
      const v = customDislike.trim();
      if (!v) return;
      if (!dislikes.includes(v)) store.patchPick({ dislikes: [...dislikes, v] });
      customDislike = '';
    };

    return el(
      'div',
      { class: 'pick-body' },
      renderSetupProgress(4),
      el('div', { class: 'wiz-kicker', text: 'STEP 4 · EXCLUDE' }),
      el('h2', { class: 'akin-question', text: '절대 빼고 싶은 조건이 있어?' }),
      el(
        'div',
        { class: 'akin-opt-grid' },
        ...allDislikes.map((tag) =>
          el('button', {
            class: 'akin-opt-card' + (dislikes.includes(tag) ? ' is-dislike-on' : ''),
            type: 'button',
            text: tag,
            onClick: () => toggleDislike(tag),
          })
        )
      ),
      el(
        'div',
        { class: 'wiz-input-row', style: 'margin-top:10px;margin-bottom:0;' },
        el('input', {
          class: 'wiz-input',
          type: 'text',
          placeholder: '제외할 조건 추가 (예: 고수 X)',
          value: customDislike,
          onInput: (e) => { customDislike = e.target.value; },
          onKeydown: (e) => { if (e.key === 'Enter') addCustomDislike(); },
        }),
        el('button', { class: 'btn-secondary', type: 'button', text: '+ 제외', onClick: addCustomDislike })
      ),
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setPickSetupStep(3) }),
        el('button', {
          class: 'btn-primary',
          type: 'button',
          text: dislikes.length ? `${dislikes.length}개 제외 · 다음 →` : '없어 · 프롬프트 받기 →',
          onClick: () => store.setPickSetupStep(5),
        })
      )
    );
  }

  function renderSetupStep5(p, settings) {
    const hasByok = Boolean(settings?.byokKey?.trim());
    const promptText = buildPickPrompt(p);

    const textarea = el('textarea', {
      class: 'wiz-textarea',
      placeholder: 'AI가 돌려준 <<<PLOT_PICK_START>>> ... 10곳+ 답변을 붙여넣으면 바로 아키네이터가 시작돼요',
      value: pasteDraft,
      onInput: (e) => {
        pasteDraft = e.target.value;
        scheduleAutoParse(pasteDraft);
      },
    });

    return el(
      'div',
      { class: 'pick-body' },
      renderSetupProgress(5),
      el('div', { class: 'wiz-kicker', text: 'STEP 5 · 10곳+ AI 추천 받기' }),
      el('h2', { class: 'akin-question', text: '프롬프트 복사 후 답변만 붙여넣어!' }),
      hasByok &&
        el('button', {
          class: 'btn-primary',
          style: 'width:100%;margin-bottom:8px;',
          type: 'button',
          disabled: generating,
          text: generating ? '12곳 추천 리스트 받는 중…' : `⚡ 내 ${settings.byokProvider === 'openai' ? 'OpenAI' : 'Gemini'} 키로 12곳 바로 뽑기`,
          onClick: async () => {
            generating = true;
            render();
            try {
              const raw = await generateWithByok({
                provider: settings.byokProvider,
                apiKey: settings.byokKey,
                prompt: promptText,
              });
              await applyPastedPool(raw);
              onToast('추천 리스트를 받아 아키네이터를 시작했어요!');
            } catch (err) {
              onToast(err.message || 'API 호출 실패');
            } finally {
              generating = false;
              render();
            }
          },
        }),
      el('button', {
        class: 'btn-primary',
        style: 'width:100%;',
        type: 'button',
        text: promptCopied ? '✓ 10곳+ 프롬프트 복사됨 · 아래 AI에 붙여넣기' : '10곳+ 추천 프롬프트 복사하기',
        onClick: async () => {
          try {
            await navigator.clipboard.writeText(promptText);
            promptCopied = true;
            onToast('10곳+ 추천 프롬프트를 복사했어요! AI 답변을 붙여넣어 주세요.');
            render();
          } catch {
            onToast('클립보드 복사에 실패했어요.');
          }
        },
      }),
      el(
        'div',
        { class: 'launcher-grid' },
        el('a', { class: 'launcher-btn', href: 'https://chatgpt.com/', target: '_blank', rel: 'noopener noreferrer', text: 'ChatGPT' }),
        el('a', { class: 'launcher-btn', href: 'https://gemini.google.com/', target: '_blank', rel: 'noopener noreferrer', text: 'Gemini' }),
        el('a', { class: 'launcher-btn', href: 'https://claude.ai/', target: '_blank', rel: 'noopener noreferrer', text: 'Claude' })
      ),
      textarea,
      el('div', {
        class: 'auto-parse-hint' + (parseHint ? ' is-warn' : ''),
        text: parseHint || '답변을 붙여넣으면 문법이 맞을 때 자동으로 아키네이터가 시작돼요.',
      }),
      el(
        'div',
        { class: 'wiz-footer', style: 'margin-top:10px;' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setPickSetupStep(4) }),
        el('button', {
          class: 'btn-secondary btn-clear-prompt',
          style: 'flex:1;',
          type: 'button',
          text: '프롬프트 전체 지우기',
          onClick: () => {
            clearTimeout(autoParseTimer);
            pasteDraft = '';
            parseHint = '';
            textarea.value = '';
            updateHintEl();
            onToast('입력창을 비웠어요.');
          },
        })
      )
    );
  }

  function renderSetup(p, settings) {
    const cfg = PICK_OPTIONS[p.kind] || PICK_OPTIONS.restaurant;
    const step = p.setupStep || 1;
    if (step === 1) return renderSetupStep1(p, cfg);
    if (step === 2) return renderSetupStep2(p);
    if (step === 3) return renderSetupStep3(p, cfg);
    if (step === 4) return renderSetupStep4(p, cfg);
    return renderSetupStep5(p, settings);
  }

  function renderAkinator(p) {
    const total = p.pool?.candidates?.length || 0;
    const rem = p.remaining || [];
    const stepNo = (p.history?.length || 0) + 1;
    const question = selectNextQuestion(rem, p.askedIds, p.kind);
    const pct = total > 1 ? Math.round(((total - rem.length) / (total - 1)) * 100) : 100;

    if (rem.length === 1) {
      return renderWinner(p, rem[0]);
    }

    const headerRow = el(
      'div',
      { class: 'akin-status-row' },
      el('span', {
        class: 'sheet-source-badge' + (p.pool?.isSample ? '' : ' is-live'),
        text: p.pool?.isSample ? `예시 12곳 · 남은 ${rem.length}곳` : `AI 후보 · 남은 ${rem.length}/${total}곳`,
      }),
      el(
        'div',
        { style: 'display:flex;gap:6px;' },
        p.history.length > 0 &&
          el('button', {
            class: 'snap-toggle-btn',
            type: 'button',
            text: '↩ 이전 질문',
            onClick: () => store.undoPickAnswer(),
          }),
        el('button', {
          class: 'snap-toggle-btn',
          type: 'button',
          text: '조건 다시',
          onClick: () => store.resetPickToSetup(),
        })
      )
    );

    const progressTrack = el(
      'div',
      { class: 'akin-bar-track' },
      el('div', { class: 'akin-bar-fill', style: `width:${Math.max(8, pct)}%` })
    );

    if (!question) {
      return el(
        'div',
        { class: 'pick-body' },
        headerRow,
        progressTrack,
        el('div', { class: 'wiz-kicker', text: `FINAL SHOWDOWN · 최후의 ${rem.length}곳` }),
        el('h2', { class: 'akin-question', text: '결승 진출! 마음이 가는 1곳을 찍어줘' }),
        el(
          'div',
          { class: 'finalist-list' },
          ...rem.map((c) =>
            el(
              'button',
              {
                class: 'finalist-card',
                type: 'button',
                onClick: () => {
                  store.choosePickWinner(c.id);
                  if (isCoord(c)) mapController.flyTo(c, 16.0, 30);
                },
              },
              el('div', { class: 'finalist-head' }, el('strong', { text: c.name }), el('span', { class: 'backup-badge', text: c.priceRange })),
              el('div', { class: 'backup-note', text: `${c.subCategory} · ${c.signatureMenu || c.vibeNote}` })
            )
          )
        )
      );
    }

    return el(
      'div',
      { class: 'pick-body' },
      headerRow,
      progressTrack,
      el('div', { class: 'wiz-kicker', text: `QUESTION ${stepNo} · ${rem.length}곳 중 좁히는 중` }),
      el('h2', { class: 'akin-question', text: question.text }),
      el(
        'div',
        { class: 'akin-btn-grid' },
        el(
          'button',
          {
            class: 'btn-primary akin-choice-btn',
            type: 'button',
            onClick: () => {
              store.answerPickQuestion(question, 'yes');
              const after = store.getState().pick.remaining;
              if (after.length === 1 && isCoord(after[0])) mapController.flyTo(after[0], 16.0, 30);
              else mapController.fitPoints(after);
            },
          },
          el('span', { text: question.yesLabel }),
          el('small', { text: `${question.yesCount}곳` })
        ),
        el(
          'button',
          {
            class: 'btn-secondary akin-choice-btn',
            type: 'button',
            onClick: () => {
              store.answerPickQuestion(question, 'no');
              const after = store.getState().pick.remaining;
              if (after.length === 1 && isCoord(after[0])) mapController.flyTo(after[0], 16.0, 30);
              else mapController.fitPoints(after);
            },
          },
          el('span', { text: question.noLabel }),
          el('small', { text: `${question.noCount}곳` })
        )
      ),
      el('button', {
        class: 'akin-skip-btn',
        type: 'button',
        text: '상관없어 · 다른 질문으로 넘어가기 →',
        onClick: () => store.answerPickQuestion(question, 'skip'),
      }),
      el(
        'div',
        { style: 'margin-top:10px;' },
        el('button', {
          class: 'snap-toggle-btn',
          style: 'width:100%;',
          type: 'button',
          text: showRemainingList ? `남은 후보 ${rem.length}곳 접기 ▲` : `남은 후보 ${rem.length}곳 미리보기 ▾`,
          onClick: () => { showRemainingList = !showRemainingList; render(); },
        }),
        showRemainingList &&
          el(
            'div',
            { class: 'finalist-list', style: 'margin-top:8px;' },
            ...rem.map((c) =>
              el(
                'button',
                {
                  class: 'finalist-card',
                  type: 'button',
                  onClick: () => {
                    store.choosePickWinner(c.id);
                    if (isCoord(c)) mapController.flyTo(c, 16.0, 30);
                  },
                },
                el('div', { class: 'finalist-head' }, el('strong', { text: c.name }), el('span', { class: 'backup-badge', text: `도보 ${c.walkMin}분` })),
                el('div', { class: 'backup-note', text: `${c.subCategory} · ${c.signatureMenu || c.vibeNote}` })
              )
            )
          )
      )
    );
  }

  function renderWinner(p, winner) {
    const naverUrl = `https://map.naver.com/p/search/${encodeURIComponent(winner.searchQuery || winner.name)}`;

    return el(
      'div',
      { class: 'pick-body' },
      el(
        'div',
        { class: 'akin-status-row' },
        el('span', { class: 'sheet-source-badge', text: p.pool?.isSample ? '🏆 최종 픽 (예시 샘플)' : '🏆 오늘의 최후의 1곳!' }),
        el('button', {
          class: 'snap-toggle-btn',
          type: 'button',
          text: '다시 고르기 ↻',
          onClick: () => {
            store.restartPickAkinator();
            mapController.fitPoints(store.getState().pick.remaining);
          },
        })
      ),
      el(
        'div',
        { class: 'winner-card' },
        el('div', { class: 'wiz-kicker', text: `${winner.subCategory} · ${winner.priceRange}` }),
        el('h2', { class: 'winner-name', text: winner.name }),
        winner.signatureMenu && el('div', { class: 'winner-menu', text: `대표 메뉴: ${winner.signatureMenu}` }),
        winner.vibeNote && el('p', { class: 'stop-vibe', text: winner.vibeNote }),
        el('div', {
          class: 'stop-cost-hint',
          style: 'margin-top:8px;',
          text: `${winner.landmarkHint || p.areaName} · 도보 약 ${winner.walkMin}분${winner.geocodeStatus === 'approx' ? ' (근사 위치)' : ''}`,
        })
      ),
      el(
        'div',
        { class: 'wiz-footer', style: 'margin-top:12px;' },
        el('a', {
          class: 'btn-secondary',
          href: naverUrl,
          target: '_blank',
          rel: 'noopener noreferrer',
          style: 'text-decoration:none;',
          text: '네이버지도',
        }),
        el('button', {
          class: 'btn-primary',
          type: 'button',
          text: '★ 이 가게로 코스 짜기',
          onClick: () => {
            store.startWizardWithAnchor({
              areaId: p.areaId,
              areaName: p.areaName,
              center: isCoord(winner) ? { lat: winner.lat, lng: winner.lng } : p.center,
              anchorName: winner.name,
            });
            onToast(`'${winner.name}'을 필수 앵커로 넣었어요!`);
          },
        })
      ),
      el(
        'div',
        { style: 'margin-top:8px;' },
        el('button', {
          class: 'akin-skip-btn',
          type: 'button',
          text: '← 조건 바꿔서 다른 10곳+ 추천받기',
          onClick: () => store.resetPickToSetup(),
        })
      )
    );
  }

  let lastRenderKey = '';
  let wasHidden = true;
  let prevStageKey = '';
  let prevStageOrder = 0;

  function render() {
    const state = store.getState();
    const nextHidden = state.mode !== 'pick';
    rootEl.hidden = nextHidden;
    if (nextHidden) {
      lastRenderKey = '';
      wasHidden = true;
      prevStageKey = '';
      prevStageOrder = 0;
      return;
    }

    const p = state.pick;
    // 좌표만 백그라운드로 보정된 경우에는 질문 카드를 불필요하게 다시 그리지 않는다
    const renderKey = JSON.stringify({
      stage: p.stage,
      kind: p.kind,
      setupStep: p.setupStep,
      areaId: p.areaId,
      areaName: p.areaName,
      radiusMeters: p.radiusMeters,
      mealTime: p.mealTime,
      likes: p.likes,
      dislikes: p.dislikes,
      remIds: (p.remaining || []).map((c) => c.id),
      askedIds: p.askedIds,
      histLen: (p.history || []).length,
      showRemainingList,
      promptCopied,
      generating,
      hasByok: Boolean(state.settings?.byokKey?.trim()),
    });
    if (renderKey === lastRenderKey) return;
    lastRenderKey = renderKey;

    const enteringMode = wasHidden;
    if (wasHidden) {
      wasHidden = false;
      triggerLayerEnter(rootEl, 'is-entering');
    }

    const isWinner = p.stage === 'akinator' && (p.remaining || []).length === 1;
    const stageKey = p.stage === 'akinator'
      ? (isWinner ? 'winner' : `akin:${p.history?.length || 0}`)
      : `setup:${p.setupStep || 1}`;
    const stageOrder = p.stage === 'akinator'
      ? (isWinner ? 500 : 100 + (p.history?.length || 0))
      : (p.setupStep || 1);

    const prevCard = rootEl.querySelector('.pick-card');
    const keepScroll = !enteringMode && prevStageKey === stageKey && prevCard ? prevCard.scrollTop : 0;
    const stepCls = !enteringMode && prevStageKey
      ? getStepTransitionClass(prevStageKey, stageKey, prevStageOrder, stageOrder)
      : '';
    prevStageKey = stageKey;
    prevStageOrder = stageOrder;

    const body = p.stage === 'akinator' ? renderAkinator(p) : renderSetup(p, state.settings);
    const stage = el('div', { class: 'step-stage' + (stepCls ? ` ${stepCls}` : '') }, body);
    const card = el('div', { class: 'pick-card' }, renderTopBar(p), stage);
    rootEl.innerHTML = '';
    rootEl.append(card);
    if (keepScroll) card.scrollTop = keepScroll;
  }

  store.subscribe(render);
  return { render, applyPastedPool };
}
