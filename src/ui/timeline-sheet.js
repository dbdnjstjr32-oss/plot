// 3단 스냅 바텀시트 + 타임라인 카드 + 원탭 플랜 B 스왑 아코디언.

import { estimateWalkFromStraight, isCoord } from '../geo/routing.js';
import { triggerLayerEnter } from './transitions.js';

const CATEGORY_META = {
  cafe: { label: '카페', cls: 'cat-chip--cafe' },
  dining: { label: '식사', cls: 'cat-chip--dining' },
  bar: { label: '술·바', cls: 'cat-chip--bar' },
  walk: { label: '산책', cls: 'cat-chip--walk' },
  culture: { label: '전시·소품', cls: 'cat-chip--culture' },
};

function formatWon(n) {
  const num = Number(n) || 0;
  if (num === 0) return '무료';
  if (num >= 10000) {
    const man = (num / 10000).toFixed(num % 10000 === 0 ? 0 : 1);
    return `${man}만원`;
  }
  return `${num.toLocaleString('ko-KR')}원`;
}

function formatWalk(meters, minutes) {
  const km = meters >= 1000 ? `${(meters / 1000).toFixed(1)}km` : `${meters}m`;
  return `도보 ${km} (${minutes}분)`;
}

function el(tag, attrs = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'text') node.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c == null || c === false) continue;
    node.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return node;
}

export function createTimelineSheet({ rootEl, store, mapController }) {
  let dragStartY = null;
  let wasHidden = true;
  let prevExpandedStopId = null;

  function cycleSnap() {
    const cur = store.getState().sheetSnap;
    const next = cur === 'collapsed' ? 'half' : cur === 'half' ? 'expanded' : 'collapsed';
    store.setSheetSnap(next);
  }

  function render() {
    const state = store.getState();
    const nextHidden = state.mode !== 'course' || !state.course;
    rootEl.hidden = nextHidden;
    if (nextHidden) {
      wasHidden = true;
      prevExpandedStopId = null;
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      triggerLayerEnter(rootEl, 'is-entering');
    }

    const prevScroll = rootEl.querySelector('.sheet-scroll')?.scrollTop || 0;
    rootEl.dataset.snap = state.sheetSnap;
    const course = state.course;
    const { legs, metrics, activeStopId, expandedBackupStopId, lastSwapDelta, showOnboardingTip } = state;

    const snapLabel = state.sheetSnap === 'collapsed' ? '펼치기 ▲' : state.sheetSnap === 'half' ? '크게 ▲' : '접기 ▼';
    const deltaIsFresh = lastSwapDelta && Date.now() - lastSwapDelta.at < 4500;
    const deltaEl = deltaIsFresh
      ? el('span', {
          class: 'delta-pill ' + (lastSwapDelta.costDelta <= 0 ? 'is-save' : 'is-add'),
          text: lastSwapDelta.costDelta === 0
            ? '동일 예산'
            : `${lastSwapDelta.costDelta > 0 ? '+' : ''}${lastSwapDelta.costDelta.toLocaleString('ko-KR')}원`,
        })
      : null;

    const badgeText = course.isSample ? '예시 코스 · 성수 샘플' : (course.meta?.area || 'AI 코스');

    const grabZone = el(
      'div',
      {
        class: 'sheet-grab-zone',
        onPointerdown: (e) => { dragStartY = e.clientY; },
        onPointerup: (e) => {
          if (dragStartY == null) return;
          const dy = e.clientY - dragStartY;
          dragStartY = null;
          if (dy < -36) store.setSheetSnap(state.sheetSnap === 'collapsed' ? 'half' : 'expanded');
          else if (dy > 36) store.setSheetSnap(state.sheetSnap === 'expanded' ? 'half' : 'collapsed');
        },
      },
      el('div', { class: 'sheet-handle-bar' }),
      el(
        'div',
        { class: 'sheet-summary-row' },
        el(
          'div',
          { class: 'sheet-title-wrap' },
          el(
            'div',
            { class: 'sheet-title-line' },
            el('span', { class: 'sheet-source-badge' + (course.isSample ? '' : ' is-live'), text: badgeText }),
            el('h1', { class: 'sheet-course-title', text: course.meta?.title || '오늘의 코스' })
          ),
          el(
            'div',
            { class: 'sheet-metrics' },
            el('span', { text: formatWalk(metrics.totalWalkMeters, metrics.totalWalkMinutes) }),
            el('span', { text: '·' }),
            el('span', { text: `1인 예상 ${formatWon(metrics.totalBudgetPerPerson)}` }),
            deltaEl
          )
        ),
        el('button', { class: 'snap-toggle-btn', type: 'button', text: snapLabel, onClick: cycleSnap })
      )
    );

    const scrollBody = el('div', { class: 'sheet-scroll' });
    const heelsMode = Boolean(course.meta?.heelsMode);

    course.stops.forEach((stop, idx) => {
      if (idx > 0) {
        const leg = legs[idx - 1];
        if (leg) {
          scrollBody.append(
            el('div', {
              class: 'walk-connector',
              text: `도보 ${leg.minutes}분 · ${leg.meters}m${leg.source === 'osrm' ? '' : ' (예상)'}`,
            })
          );
        }
      }

      const cat = CATEGORY_META[stop.main.category] || CATEGORY_META.dining;
      const isOpen = expandedBackupStopId === stop.id;
      const backups = Array.isArray(stop.backups) ? stop.backups : [];

      const drawerAnimCls = isOpen && prevExpandedStopId !== stop.id ? ' is-drawer-entering' : '';
      const drawer = isOpen
        ? el(
            'div',
            { class: 'backup-drawer' + drawerAnimCls },
            ...backups.map((b, bIdx) => {
              const est = isCoord(stop.main) && isCoord(b)
                ? estimateWalkFromStraight(stop.main, b, heelsMode)
                : { minutes: 3, meters: 220 };
              const costDiff = (Number(b.costPerPerson) || 0) - (Number(stop.main.costPerPerson) || 0);
              const diffText = costDiff === 0 ? '예산 동일' : `${costDiff > 0 ? '+' : ''}${costDiff.toLocaleString('ko-KR')}원`;

              return el(
                'div',
                { class: 'backup-item' },
                el(
                  'div',
                  { class: 'backup-info' },
                  el(
                    'div',
                    { class: 'backup-title-row' },
                    el('span', { class: 'backup-badge', text: `B${bIdx + 1} · 도보 ${est.minutes}분` }),
                    el('span', { text: b.name })
                  ),
                  el('p', { class: 'backup-note', text: `${b.vibeNote || b.landmarkHint || ''} (${diffText})` })
                ),
                el('button', {
                  class: 'backup-swap-btn',
                  type: 'button',
                  text: '이걸로 바꾸기',
                  onClick: () => store.swapBackup(stop.id, bIdx),
                })
              );
            })
          )
        : null;

      const card = el(
        'article',
        { class: 'stop-card' + (activeStopId === stop.id ? ' is-active' : '') },
        el(
          'div',
          { class: 'stop-card-head' },
          el(
            'button',
            {
              class: 'stop-main-tap',
              type: 'button',
              onClick: () => {
                store.setActiveStop(stop.id);
                if (isCoord(stop.main)) mapController.flyTo(stop.main, 15.8, 30);
              },
            },
            el(
              'div',
              { class: 'stop-meta-line' },
              el('span', { class: 'stop-index-badge' + (stop.isAnchor ? ' is-anchor' : ''), text: String(idx + 1) }),
              el('span', { class: 'stop-time', text: `${stop.timeStart} – ${stop.timeEnd}` }),
              el('span', { class: `cat-chip ${cat.cls}`, text: cat.label }),
              stop.isAnchor && el('span', { class: 'anchor-tag', text: '★ 앵커' }),
              stop.main.geocodeStatus === 'approx' && el('span', { class: 'backup-badge', text: '근사 위치' })
            ),
            el('h2', { class: 'stop-name', text: stop.main.name }),
            stop.main.vibeNote && el('p', { class: 'stop-vibe', text: stop.main.vibeNote })
          )
        ),
        el(
          'div',
          { class: 'stop-sub-row' },
          el('span', {
            class: 'stop-cost-hint',
            text: `1인 ${formatWon(stop.main.costPerPerson)}${stop.main.landmarkHint ? ` · ${stop.main.landmarkHint}` : ''}`,
          }),
          backups.length > 0 &&
            el(
              'div',
              { class: 'swap-trigger-wrap' },
              el('button', {
                class: 'swap-pill-btn' + (isOpen ? ' is-open' : ''),
                type: 'button',
                text: isOpen ? '플랜 B 접기 ✕' : `웨이팅? 플랜 B ${backups.length}곳 ↻`,
                onClick: () => store.toggleBackupDrawer(stop.id),
              })
            )
        ),
        showOnboardingTip &&
          idx === 0 &&
          backups.length > 0 &&
          el('div', { class: 'onboarding-tip-inline', text: '💡 웨이팅 시 위 [플랜 B] 버튼으로 300m 내 대안 즉시 교체' }),
        drawer
      );

      scrollBody.append(card);
    });

    rootEl.innerHTML = '';
    rootEl.append(grabZone, scrollBody);
    scrollBody.scrollTop = prevScroll;
    if (expandedBackupStopId && expandedBackupStopId !== prevExpandedStopId) {
      const openDrawer = scrollBody.querySelector('.backup-drawer');
      openDrawer?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
    prevExpandedStopId = expandedBackupStopId;
  }

  store.subscribe(render);
  return { render };
}
