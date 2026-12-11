// 5단계 데이트·약속 위저드 UI — 추천지역 3개 + 직접 입력 + 반경 드래그 + 문법 일치 시 자동 지도 그리기.

import { DISTRICTS, findDistrict } from '../data/districts.js';
import {
  RELATIONSHIP_OPTIONS,
  MOOD_TAGS,
  BUDGET_OPTIONS,
  buildPlotPrompt,
} from '../ai/prompt-builder.js';
import { parseCourseResponse } from '../ai/course-parser.js';
import { generateWithByok } from '../ai/byok-client.js';
import { resolveAreaCenter } from '../geo/geocoder.js';
import { radiusToZoom } from './home-view.js';
import { triggerLayerEnter, getStepTransitionClass } from './transitions.js';

const RECOMMENDED_DISTRICTS = DISTRICTS.slice(0, 3);

const TIME_PRESETS = [
  { id: 'lunch', label: '점심~오후', start: '12:00', end: '17:00' },
  { id: 'afternoon', label: '오후~저녁', start: '14:00', end: '20:30' },
  { id: 'evening', label: '퇴근 후 저녁', start: '18:30', end: '22:30' },
  { id: 'night', label: '밤 술자리', start: '20:00', end: '23:50' },
];

const HOURS_LIST = Array.from({ length: 15 }, (_, i) => {
  const h = String(i + 9).padStart(2, '0');
  return [`${h}:00`, `${h}:30`];
}).flat();

function formatRadius(meters) {
  const m = Number(meters) || 600;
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

export function createWizardView({ rootEl, store, mapController, onCourseReady, onToast }) {
  let pasteDraft = '';
  let promptCopied = false;
  let generating = false;
  let anchorOpen = false;
  let anchorInput = '';
  let areaQuery = '';
  let parseHint = '';
  let autoParseTimer = 0;

  async function applyPastedText(text) {
    const w = store.getState().wizard;
    const parsed = parseCourseResponse(text, {
      area: w.areaName,
      center: w.center,
      startTime: w.startTime,
      endTime: w.endTime,
      relationship: w.relationship,
      heelsMode: w.moodTags.includes('#구두신음'),
      startPoint: w.startPoint,
    });
    promptCopied = false;
    pasteDraft = '';
    parseHint = '';
    await onCourseReady(parsed);
  }

  function updateHintEl() {
    const node = rootEl.querySelector('.auto-parse-hint');
    if (node) {
      node.textContent = parseHint || '답변을 붙여넣으면 문법이 맞을 때 바로 지도에 코스를 그려요.';
      node.classList.toggle('is-warn', Boolean(parseHint));
    }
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
        const w = store.getState().wizard;
        parseCourseResponse(trimmed, {
          area: w.areaName,
          center: w.center,
          startTime: w.startTime,
          endTime: w.endTime,
          relationship: w.relationship,
          heelsMode: w.moodTags.includes('#구두신음'),
          startPoint: w.startPoint,
        });
        await applyPastedText(trimmed);
        onToast('답변을 인식해서 지도에 코스를 바로 그렸어요!');
      } catch (err) {
        parseHint = err?.message || '아직 답변이 완성되지 않았어요. 다시 복사해 주세요.';
        updateHintEl();
      }
    }, 180);
  }

  function renderHeader(step) {
    const segs = Array.from({ length: 5 }, (_, i) =>
      el('div', { class: 'wiz-seg' + (i < step ? ' is-on' : '') })
    );
    return el(
      'div',
      { class: 'wiz-top' },
      el('div', { class: 'wiz-progress', role: 'progressbar', 'aria-valuenow': step, 'aria-valuemax': 5 }, ...segs),
      el('span', { class: 'wiz-step-num', text: `${step} / 5` }),
      el('button', {
        class: 'wiz-close-btn',
        type: 'button',
        'aria-label': '위저드 닫기',
        text: '✕',
        onClick: () => store.closeWizard(),
      })
    );
  }

  async function resolveCustomArea(query) {
    const q = query.trim();
    if (!q) return;
    const hit = findDistrict(q);
    if (hit) {
      store.patchWizard({
        areaId: hit.id,
        areaName: hit.name,
        center: { ...hit.center },
        startPointName: hit.startStation.name,
        startPoint: { ...hit.startStation },
      });
      mapController.flyTo(hit.center, radiusToZoom(store.getState().wizard.radiusMeters), 28);
      return;
    }
    const hitCoord = await resolveAreaCenter(q, {
      kakaoWorkerUrl: store.getState().settings?.kakaoWorkerUrl,
    });
    if (hitCoord) {
      const center = { lat: Number(hitCoord.lat), lng: Number(hitCoord.lng) };
      store.patchWizard({ areaId: 'custom', areaName: q, center, startPointName: `${q} 중심`, startPoint: center });
      mapController.flyTo(center, radiusToZoom(store.getState().wizard.radiusMeters), 28);
      return;
    }
    store.patchWizard({ areaId: 'custom', areaName: q, startPointName: `${q} 중심` });
  }

  function renderStep1(w) {
    const radiusLabelEl = el('strong', { class: 'radius-val-pill', text: formatRadius(w.radiusMeters) });

    const searchInput = el('input', {
      class: 'wiz-input',
      type: 'text',
      placeholder: '만날 지역·역 직접 입력 (예: 청주 율량동, 판교)',
      value: areaQuery,
      onInput: (e) => {
        areaQuery = e.target.value;
        const hit = findDistrict(areaQuery);
        if (hit && hit.id !== w.areaId) {
          store.patchWizard({
            areaId: hit.id,
            areaName: hit.name,
            center: { ...hit.center },
            startPointName: hit.startStation.name,
            startPoint: { ...hit.startStation },
          });
          mapController.flyTo(hit.center, radiusToZoom(w.radiusMeters), 28);
        }
      },
      onKeydown: (e) => {
        if (e.key === 'Enter') resolveCustomArea(areaQuery);
      },
    });

    const searchBtn = el('button', {
      class: 'btn-secondary',
      type: 'button',
      text: '이동',
      onClick: () => resolveCustomArea(areaQuery),
    });

    const gpsBtn = el('button', {
      class: 'btn-secondary',
      type: 'button',
      text: 'GPS',
      onClick: () => {
        if (!navigator.geolocation) return onToast('이 브라우저에서 위치 기능을 지원하지 않아요.');
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            const center = { lat: pos.coords.latitude, lng: pos.coords.longitude };
            areaQuery = '내 주변 상권';
            store.patchWizard({
              areaId: 'gps',
              areaName: '내 주변 상권',
              center,
              startPointName: '현재 위치',
              startPoint: center,
            });
            mapController.flyTo(center, radiusToZoom(w.radiusMeters), 28);
            onToast('현재 위치로 지도를 맞췄어요.');
          },
          () => onToast('위치 권한이 거절되어 기본 상권을 유지했어요.')
        );
      },
    });

    const chips = RECOMMENDED_DISTRICTS.map((d) =>
      el('button', {
        class: 'chip-btn chip-sm' + (w.areaId === d.id ? ' is-selected' : ''),
        type: 'button',
        text: d.name,
        onClick: () => {
          areaQuery = d.name;
          store.patchWizard({
            areaId: d.id,
            areaName: d.name,
            center: { ...d.center },
            startPointName: d.startStation.name,
            startPoint: { ...d.startStation },
          });
          mapController.flyTo(d.center, radiusToZoom(w.radiusMeters), 28);
        },
      })
    );

    const rangeInput = el('input', {
      class: 'radius-range',
      type: 'range',
      min: '300',
      max: '2000',
      step: '100',
      value: String(w.radiusMeters || 600),
      'aria-label': '코스 반경 조절',
      onInput: (e) => {
        const val = Number(e.target.value);
        radiusLabelEl.textContent = formatRadius(val);
        mapController.updateRadiusCircle(w.center, val);
      },
      onChange: (e) => {
        const val = Number(e.target.value);
        store.patchWizard({ radiusMeters: val });
        mapController.flyTo(w.center, radiusToZoom(val), 28);
      },
    });

    const activeLabel = areaQuery.trim() && !findDistrict(areaQuery) ? areaQuery.trim() : w.areaName;

    return el(
      'div',
      {},
      el('div', { class: 'wiz-kicker', text: 'STEP 1 · LOCATION' }),
      el('h2', { class: 'wiz-title', text: '오늘 어디서 만날까?' }),
      el('div', { class: 'wiz-input-row', style: 'margin-bottom:8px;' }, searchInput, searchBtn, gpsBtn),
      el('div', { class: 'chip-grid', style: 'margin-bottom:12px;' }, ...chips),
      el(
        'div',
        { class: 'radius-slider-box' },
        el('div', { class: 'radius-slider-head' }, el('span', { text: '동선 반경 드래그' }), radiusLabelEl),
        rangeInput,
        el('div', { class: 'radius-scale' }, el('span', { text: '300m' }), el('span', { text: '1km' }), el('span', { text: '2km' }))
      ),
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', {
          class: 'btn-primary',
          type: 'button',
          text: `${activeLabel} 코스 짜기 →`,
          onClick: async () => {
            if (areaQuery.trim() && areaQuery.trim() !== w.areaName) {
              await resolveCustomArea(areaQuery);
            }
            store.setWizardStep(2);
          },
        })
      )
    );
  }

  function renderStep2(w) {
    const presetChips = TIME_PRESETS.map((p) => {
      const selected = w.startTime === p.start && w.endTime === p.end;
      return el('button', {
        class: 'akin-opt-card' + (selected ? ' is-selected' : ''),
        type: 'button',
        text: p.label,
        onClick: () => store.patchWizard({ startTime: p.start, endTime: p.end }),
      });
    });

    const makeSelect = (val, onChange) =>
      el(
        'select',
        { class: 'time-select', onChange: (e) => onChange(e.target.value) },
        ...HOURS_LIST.map((h) => el('option', { value: h, selected: h === val ? 'selected' : false, text: h }))
      );

    return el(
      'div',
      {},
      el('div', { class: 'wiz-kicker', text: 'STEP 2 · TIME WINDOW' }),
      el('h2', { class: 'wiz-title', text: '몇 시부터 몇 시까지?' }),
      el('div', { class: 'akin-opt-grid' }, ...presetChips),
      el(
        'div',
        { class: 'time-range-box' },
        el(
          'div',
          { class: 'time-range-head' },
          el('span', { text: '세부 시간' }),
          el('span', {
            text: Number(w.startTime.split(':')[0]) >= 18 ? '🌙 저녁·야간 라운지 테마 자동 전환' : '☀️ 낮 페이퍼 테마',
          })
        ),
        el(
          'div',
          { class: 'time-selects' },
          makeSelect(w.startTime, (v) => {
            const patch = { startTime: v };
            if (v >= w.endTime) {
              const idx = HOURS_LIST.indexOf(v);
              patch.endTime = HOURS_LIST[Math.min(HOURS_LIST.length - 1, idx + 4)] || '23:30';
            }
            store.patchWizard(patch);
          }),
          el('span', { text: '—' }),
          makeSelect(w.endTime, (v) => {
            if (v <= w.startTime) return onToast('종료 시간은 시작 시간보다 뒤여야 해요.');
            store.patchWizard({ endTime: v });
          })
        )
      ),
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setWizardStep(1) }),
        el('button', { class: 'btn-primary', type: 'button', text: '다음 →', onClick: () => store.setWizardStep(3) })
      )
    );
  }

  function renderStep3(w) {
    const modeRow = el(
      'div',
      { class: 'akin-opt-grid', style: 'margin-bottom:8px;' },
      el('button', {
        class: 'akin-opt-card' + (w.transportMode === 'walk' ? ' is-selected' : ''),
        type: 'button',
        text: `🚇 ${w.startPointName}`,
        onClick: () => store.patchWizard({ transportMode: 'walk' }),
      }),
      el('button', {
        class: 'akin-opt-card' + (w.transportMode === 'car' ? ' is-selected' : ''),
        type: 'button',
        text: '🚗 자차 (주차 우선)',
        onClick: () => store.patchWizard({ transportMode: 'car' }),
      })
    );

    const walkRow = el(
      'div',
      { class: 'akin-opt-grid' },
      el('button', {
        class: 'akin-opt-card' + (w.walkLimit === 'short' ? ' is-selected' : ''),
        type: 'button',
        text: '도보 10분 이내 컷',
        onClick: () => store.patchWizard({ walkLimit: 'short' }),
      }),
      el('button', {
        class: 'akin-opt-card' + (w.walkLimit === 'normal' ? ' is-selected' : ''),
        type: 'button',
        text: '산책 포함 여유롭게',
        onClick: () => store.patchWizard({ walkLimit: 'normal' }),
      })
    );

    const anchorAdd = () => {
      const name = anchorInput.trim();
      if (!name || w.anchors.length >= 2) return;
      store.patchWizard({ anchors: [...w.anchors, name] });
      anchorInput = '';
    };

    const anchorBox = el(
      'div',
      { class: 'anchor-accordion' },
      el('button', {
        class: 'chip-btn chip-sm',
        type: 'button',
        text: anchorOpen || w.anchors.length ? `★ 필수 앵커 장소 (${w.anchors.length}/2)` : '+ 인스타·카톡서 본 가게 넣기 (선택)',
        onClick: () => { anchorOpen = !anchorOpen; render(); },
      }),
      (anchorOpen || w.anchors.length > 0) &&
        el(
          'div',
          { style: 'margin-top:8px;' },
          w.anchors.length < 2 &&
            el(
              'div',
              { class: 'wiz-input-row', style: 'margin-bottom:6px;' },
              el('input', {
                class: 'wiz-input',
                type: 'text',
                placeholder: '꼭 들를 식당/카페명 입력 (예: 능동미나리)',
                value: anchorInput,
                onInput: (e) => { anchorInput = e.target.value; },
                onKeydown: (e) => { if (e.key === 'Enter') anchorAdd(); },
              }),
              el('button', { class: 'btn-secondary', type: 'button', text: '추가', onClick: anchorAdd })
            ),
          el(
            'div',
            { class: 'anchor-list' },
            ...w.anchors.map((a, idx) =>
              el(
                'div',
                { class: 'anchor-pill' },
                el('span', { text: `★ ${a}` }),
                el('button', {
                  type: 'button',
                  text: '삭제',
                  onClick: () => store.patchWizard({ anchors: w.anchors.filter((_, i) => i !== idx) }),
                })
              )
            )
          )
        )
    );

    return el(
      'div',
      {},
      el('div', { class: 'wiz-kicker', text: 'STEP 3 · START & ANCHOR' }),
      el('h2', { class: 'wiz-title', text: '어디서 시작해? 꼭 갈 곳 있어?' }),
      modeRow,
      walkRow,
      anchorBox,
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setWizardStep(2) }),
        el('button', { class: 'btn-primary', type: 'button', text: '다음 →', onClick: () => store.setWizardStep(4) })
      )
    );
  }

  function renderStep4(w) {
    const tiles = RELATIONSHIP_OPTIONS.map((opt) =>
      el(
        'button',
        {
          class: 'vibe-tile' + (w.relationship === opt.id ? ' is-selected' : ''),
          type: 'button',
          onClick: () => {
            store.patchWizard({ relationship: opt.id });
            setTimeout(() => store.setWizardStep(5), 140);
          },
        },
        el('div', { class: 'vibe-tile-title', text: opt.label }),
        el('div', { class: 'vibe-tile-sub', text: opt.desc })
      )
    );

    return el(
      'div',
      {},
      el('div', { class: 'wiz-kicker', text: 'STEP 4 · VIBE' }),
      el('h2', { class: 'wiz-title', text: '누구와 어떤 온도로?' }),
      el('div', { class: 'tile-grid-2x2' }, ...tiles),
      el(
        'div',
        { class: 'wiz-footer' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setWizardStep(3) }),
        el('button', { class: 'btn-primary', type: 'button', text: '다음 →', onClick: () => store.setWizardStep(5) })
      )
    );
  }

  function renderStep5(w, settings) {
    const hasByok = Boolean(settings?.byokKey?.trim());
    const budgetChips = BUDGET_OPTIONS.map((b) =>
      el('button', {
        class: 'chip-btn chip-sm' + (w.budgetCap === b.id ? ' is-selected' : ''),
        type: 'button',
        text: b.label,
        onClick: () => store.patchWizard({ budgetCap: b.id }),
      })
    );

    const moodChips = MOOD_TAGS.map((tag) => {
      const on = w.moodTags.includes(tag);
      return el('button', {
        class: 'chip-btn chip-sm' + (on ? ' is-selected' : ''),
        type: 'button',
        text: tag,
        onClick: () => {
          const next = on ? w.moodTags.filter((t) => t !== tag) : [...w.moodTags, tag];
          store.patchWizard({ moodTags: next });
        },
      });
    });

    const promptText = buildPlotPrompt(w);

    const copyBtn = el('button', {
      class: 'btn-primary',
      style: 'width:100%;',
      type: 'button',
      text: promptCopied ? '✓ 프롬프트 복사됨 · 아래 AI에 붙여넣기' : '코스 프롬프트 복사하기',
      onClick: async () => {
        try {
          await navigator.clipboard.writeText(promptText);
          promptCopied = true;
          onToast('프롬프트를 복사했어요! AI 답변을 붙여넣으면 바로 그려져요.');
          render();
        } catch {
          onToast('클립보드 복사에 실패했어요. 수동 복사를 이용해 주세요.');
        }
      },
    });

    const byokBtn = hasByok
      ? el('button', {
          class: 'btn-primary',
          style: 'width:100%;',
          type: 'button',
          disabled: generating,
          text: generating ? '코스 + 플랜 B 생성 중…' : `⚡ 내 ${settings.byokProvider === 'openai' ? 'OpenAI' : 'Gemini'} 키로 바로 코스 만들기`,
          onClick: async () => {
            generating = true;
            render();
            try {
              const raw = await generateWithByok({
                provider: settings.byokProvider,
                apiKey: settings.byokKey,
                prompt: promptText,
              });
              await applyPastedText(raw);
              onToast('코스와 반경 300m 플랜 B까지 지도에 그렸어요!');
            } catch (err) {
              onToast(err.message || 'API 호출에 실패했어요.');
            } finally {
              generating = false;
              render();
            }
          },
        })
      : null;

    const launchers = el(
      'div',
      { class: 'launcher-grid' },
      el('a', { class: 'launcher-btn', href: 'https://chatgpt.com/', target: '_blank', rel: 'noopener noreferrer', text: 'ChatGPT' }),
      el('a', { class: 'launcher-btn', href: 'https://gemini.google.com/', target: '_blank', rel: 'noopener noreferrer', text: 'Gemini' }),
      el('a', { class: 'launcher-btn', href: 'https://claude.ai/', target: '_blank', rel: 'noopener noreferrer', text: 'Claude' })
    );

    const pasteBox = el('textarea', {
      class: 'wiz-textarea',
      placeholder: 'AI가 돌려준 <<<PLOT_JSON_START>>> ... 답변을 붙여넣으면 바로 지도에 그려져요',
      value: pasteDraft,
      onInput: (e) => {
        pasteDraft = e.target.value;
        scheduleAutoParse(pasteDraft);
      },
    });

    return el(
      'div',
      {},
      el('div', { class: 'wiz-kicker', text: 'STEP 5 · BUDGET & MOOD' }),
      el('h2', { class: 'wiz-title', text: '1인 예산과 무드만 맞추면 끝!' }),
      el('div', { class: 'chip-grid', style: 'margin-bottom:8px;' }, ...budgetChips),
      el('div', { class: 'chip-grid', style: 'margin-bottom:10px;' }, ...moodChips),
      byokBtn && el('div', { style: 'margin-bottom:8px;' }, byokBtn),
      copyBtn,
      launchers,
      pasteBox,
      el('div', {
        class: 'auto-parse-hint' + (parseHint ? ' is-warn' : ''),
        text: parseHint || '답변을 붙여넣으면 문법이 맞을 때 바로 지도에 코스를 그려요.',
      }),
      el(
        'div',
        { class: 'wiz-footer', style: 'margin-top:10px;' },
        el('button', { class: 'btn-secondary', type: 'button', text: '이전', onClick: () => store.setWizardStep(4) }),
        el('button', {
          class: 'btn-secondary btn-clear-prompt',
          style: 'flex:1;',
          type: 'button',
          text: '프롬프트 전체 지우기',
          onClick: () => {
            clearTimeout(autoParseTimer);
            pasteDraft = '';
            parseHint = '';
            pasteBox.value = '';
            updateHintEl();
            onToast('입력창을 비웠어요.');
          },
        })
      )
    );
  }

  let wasHidden = true;
  let prevStep = 0;

  function render() {
    const state = store.getState();
    const nextHidden = state.mode !== 'wizard';
    rootEl.hidden = nextHidden;
    if (nextHidden) {
      wasHidden = true;
      prevStep = 0;
      return;
    }

    const step = state.wizardStep;
    const enteringMode = wasHidden;
    if (wasHidden) {
      wasHidden = false;
      triggerLayerEnter(rootEl, 'is-entering');
    }

    const prevCard = rootEl.querySelector('.wizard-card');
    const keepScroll = !enteringMode && prevStep === step && prevCard ? prevCard.scrollTop : 0;
    const stepCls = !enteringMode && prevStep ? getStepTransitionClass(String(prevStep), String(step), prevStep, step) : '';
    prevStep = step;

    rootEl.innerHTML = '';
    const w = state.wizard;
    let body;
    if (step === 1) body = renderStep1(w);
    else if (step === 2) body = renderStep2(w);
    else if (step === 3) body = renderStep3(w);
    else if (step === 4) body = renderStep4(w);
    else body = renderStep5(w, state.settings);

    const stage = el('div', { class: 'step-stage' + (stepCls ? ` ${stepCls}` : '') }, body);
    const card = el('div', { class: 'wizard-card' }, renderHeader(step), stage);
    rootEl.append(card);
    if (keepScroll) card.scrollTop = keepScroll;
  }

  store.subscribe(render);
  return { render, applyPastedText };
}
