// PLOT 메인 홈 화면: 데이트·약속 풀코스 + 점심/저녁 식당 아키네이터 + 카페 아키네이터 진입 허브.

import { triggerLayerEnter } from './transitions.js';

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

export function createHomeView({ rootEl, store, mapController, onInstallRequest }) {
  let wasHidden = true;

  function isStandaloneApp() {
    if (typeof window === 'undefined') return true;
    return Boolean(
      window.ReactNativeWebView != null ||
        window.Capacitor?.isNativePlatform?.() ||
        window.matchMedia?.('(display-mode: standalone)')?.matches ||
        window.navigator?.standalone
    );
  }

  function render() {
    const state = store.getState();
    const nextHidden = state.mode !== 'home';
    rootEl.hidden = nextHidden;
    if (nextHidden) {
      wasHidden = true;
      return;
    }
    if (wasHidden) {
      wasHidden = false;
      triggerLayerEnter(rootEl, 'is-entering');
    }

    const course = state.course;
    const courseLabel = course
      ? `${course.isSample ? '[예시] ' : ''}${course.meta?.title || '저장된 코스'}`
      : '성수동 예시 코스 보기';

    const card = el(
      'div',
      { class: 'home-card' },
      el('div', { class: 'wiz-kicker', text: 'PLOT · TODAY GUIDE' }),
      el('h1', { class: 'home-title', text: '오늘 어디서 뭐 할까?' }),
      el('p', {
        class: 'home-sub',
        text: '데이트 풀코스부터 점심·저녁·카페 아키네이터까지 지도 위에서 한 번에 결정해요.',
      }),

      // Main Core Feature: Date/Hangout Course
      el(
        'div',
        { class: 'home-hero-box' },
        el(
          'div',
          { class: 'home-hero-head' },
          el('span', { class: 'home-pill-tag', text: 'MAIN · 동선 & 플랜 B' }),
          el('h2', { class: 'home-box-title', text: '데이트·약속 풀코스 만들기' }),
          el('p', {
            class: 'home-box-desc',
            text: '동네·시간·예산만 고르면 1~4차 동선과 웨이팅 대비 300m 플랜 B까지 쫙 그려요.',
          })
        ),
        el(
          'div',
          { class: 'home-hero-actions' },
          el('button', {
            class: 'btn-primary',
            type: 'button',
            text: '5단계로 새 코스 짜기 →',
            onClick: () => {
              store.openWizard(1);
              mapController.flyTo(store.getState().wizard.center, 14.1, 28);
            },
          }),
          el('button', {
            class: 'btn-secondary home-resume-btn',
            type: 'button',
            text: `🗺️ ${courseLabel}`,
            onClick: () => {
              store.openCourse();
            },
          })
        )
      ),

      // Side Feature Section: Restaurant & Cafe Akinator
      el('div', { class: 'home-section-label', text: 'SIDE · 10곳+ AI 아키네이터 픽' }),
      el(
        'div',
        { class: 'home-side-grid' },
        el(
          'button',
          {
            class: 'home-side-card',
            type: 'button',
            onClick: () => {
              store.openPick('restaurant');
              const p = store.getState().pick;
              mapController.flyTo(p.center, radiusToZoom(p.radiusMeters), 22);
            },
          },
          el('div', { class: 'home-side-icon', text: '🍽️' }),
          el('div', { class: 'home-side-title', text: '점심·저녁 뭐 먹지?' }),
          el('div', { class: 'home-side-desc', text: '호불호·반경 → 10곳+ 추천 → 질문으로 최후 1곳' })
        ),
        el(
          'button',
          {
            class: 'home-side-card',
            type: 'button',
            onClick: () => {
              store.openPick('cafe');
              const p = store.getState().pick;
              mapController.flyTo(p.center, radiusToZoom(p.radiusMeters), 22);
            },
          },
          el('div', { class: 'home-side-icon', text: '☕' }),
          el('div', { class: 'home-side-title', text: '어디 카페 가지?' }),
          el('div', { class: 'home-side-desc', text: '뷰·디저트·카공 → 10곳+ 추천 → 질문으로 최후 1곳' })
        )
      ),
      !isStandaloneApp() &&
        onInstallRequest &&
        el('button', {
          class: 'home-install-btn',
          type: 'button',
          text: /iPhone|iPad|iPod/i.test(navigator.userAgent || '')
            ? '📲 아이폰 홈 화면에 앱으로 추가하기'
            : '📲 홈 화면에 PLOT 앱으로 설치하기',
          onClick: () => onInstallRequest(),
        })
    );

    rootEl.innerHTML = '';
    rootEl.append(card);
  }

  store.subscribe(render);
  return { render };
}

export function radiusToZoom(meters) {
  const m = Number(meters) || 800;
  if (m <= 350) return 15.3;
  if (m <= 600) return 14.7;
  if (m <= 900) return 14.1;
  if (m <= 1400) return 13.5;
  return 12.8;
}
