// PLOT 메인 엔트리: 메인 홈, 데이트 코스, 5단계 위저드, 식당/카페 아키네이터, 클립보드 자동 감지 배선.

import { createStore } from './state/store.js';
import { createMapController } from './map/map-controller.js';
import { createHomeView } from './ui/home-view.js';
import { createWizardView } from './ui/wizard.js';
import { createPickView } from './ui/pick-view.js';
import { createTimelineSheet } from './ui/timeline-sheet.js';
import { openShareModal } from './ui/share-modal.js';
import { openSettingsModal } from './ui/settings-modal.js';
import { geocodeCoursePlaces, geocodePickCandidates } from './geo/geocoder.js';
import { triggerLayerEnter, openModalWithMotion, closeModalWithMotion } from './ui/transitions.js';
import { initTossMiniApp, isTossMiniApp } from './platform/toss-bridge.js';
import { hasPlotSignature } from './ai/course-parser.js';
import { hasPickSignature } from './ai/pick-parser.js';

const store = createStore();

const mapEl = document.getElementById('map');
const fallbackBannerEl = document.getElementById('map-fallback-banner');
const homeRoot = document.getElementById('home-root');
const wizardRoot = document.getElementById('wizard-root');
const pickRoot = document.getElementById('pick-root');
const timelineRoot = document.getElementById('timeline-root');
const headerBadge = document.getElementById('header-badge');
const btnNewCourse = document.getElementById('btn-new-course');
const btnThemeToggle = document.getElementById('btn-theme-toggle');
const themeIcon = document.getElementById('theme-icon');
const btnShareOpen = document.getElementById('btn-share-open');
const btnSettingsOpen = document.getElementById('btn-settings-open');
const btnFitCourse = document.getElementById('btn-fit-course');
const btnHomeLogo = document.getElementById('btn-home-logo');
const modalRoot = document.getElementById('modal-root');
const clipboardToast = document.getElementById('clipboard-toast');
const toastBar = document.getElementById('toast-bar');
const themeMeta = document.querySelector('meta[name="theme-color"]');

let toastTimer = 0;
let prevMode = store.getState().mode;

function showToast(msg) {
  toastBar.textContent = msg;
  const wasHidden = toastBar.hidden;
  toastBar.hidden = false;
  if (wasHidden) triggerLayerEnter(toastBar, 'is-toast-entering', 220);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastBar.hidden = true; }, 3200);
}

const mapController = createMapController({
  containerEl: mapEl,
  fallbackBannerEl,
  onSelectStop: (stopId) => store.setActiveStop(stopId),
});

async function handleCourseReady(parsedCourse) {
  store.setCourse(parsedCourse);
  mapController.fitCourse(parsedCourse);

  const state = store.getState();
  showToast('장소 정확한 좌표를 지도에서 확인하는 중…');
  await geocodeCoursePlaces(state.course, {
    districtCenter: parsedCourse.meta?.center || state.wizard.center,
    kakaoWorkerUrl: state.settings.kakaoWorkerUrl,
  });
  store.notifyChange();
  store.refreshRoutes();
  mapController.fitCourse(store.getState().course);
}

async function handlePickPoolReady(parsedPool) {
  store.startPickAkinator(parsedPool);
  mapController.fitPoints(parsedPool.candidates);

  const state = store.getState();
  showToast('추천 장소 좌표를 지도에 맞추는 중…');
  await geocodePickCandidates(state.pick.pool, {
    districtCenter: parsedPool.meta?.center || state.pick.center,
    kakaoWorkerUrl: state.settings.kakaoWorkerUrl,
  });
  // 지오코딩 12건 완료 후 1회만 좌표 동기화 (장소마다 카드가 12번 리렌더되며 깜빡이던 현상 제거)
  const cur = store.getState().pick;
  if (cur.pool === state.pick.pool) {
    const byId = new Map((cur.pool?.candidates || []).map((c) => [c.id, c]));
    const syncedRem = (cur.remaining || []).map((r) => byId.get(r.id) || r);
    store.patchPick({ remaining: syncedRem });
    if (store.getState().mode === 'pick') {
      mapController.fitPoints(store.getState().pick.remaining);
    }
  }
}

let deferredInstallPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

function openInstallGuideModal() {
  const isIOS = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
  const close = () => closeModalWithMotion(modalRoot);
  modalRoot.onclick = (e) => {
    if (e.target === modalRoot) close();
  };

  const card = document.createElement('div');
  card.className = 'modal-card';
  card.innerHTML = isIOS
    ? `
      <div class="wiz-top">
        <strong>아이폰(iOS) 앱으로 설치하기</strong>
        <button class="wiz-close-btn" type="button" aria-label="닫기">✕</button>
      </div>
      <p class="stop-vibe" style="margin-bottom:12px;">Safari에서 홈 화면에 추가하면 일반 앱처럼 전체 화면과 전용 아이콘으로 바로 실행할 수 있어요.</p>
      <div class="home-hero-box" style="margin-bottom:14px;">
        <div style="font-size:13px;font-weight:700;line-height:1.7;">
          1. Safari 하단 <strong>공유 버튼(□↑)</strong>을 누르세요.<br/>
          2. 아래로 내려 <strong>‘홈 화면에 추가’</strong>를 선택하세요.<br/>
          3. 오른쪽 위 <strong>‘추가’</strong>를 누르면 PLOT 앱 설치 완료!
        </div>
      </div>
      <button class="btn-primary" type="button" style="width:100%;">확인했어요</button>
    `
    : `
      <div class="wiz-top">
        <strong>안드로이드·삼성 앱으로 설치하기</strong>
        <button class="wiz-close-btn" type="button" aria-label="닫기">✕</button>
      </div>
      <p class="stop-vibe" style="margin-bottom:12px;">크롬/삼성 인터넷 메뉴에서 ‘홈 화면에 추가’ 또는 ‘앱 설치’를 누르면 바로 앱처럼 설치돼요.</p>
      <div class="home-hero-box" style="margin-bottom:14px;">
        <div style="font-size:13px;font-weight:700;line-height:1.7;">
          1. 브라우저 오른쪽 위(또는 아래) <strong>메뉴(⋮ / ≡)</strong>를 누르세요.<br/>
          2. <strong>‘앱 설치’</strong> 또는 <strong>‘홈 화면에 추가’</strong>를 누르면 완료!
        </div>
      </div>
      <button class="btn-primary" type="button" style="width:100%;">확인했어요</button>
    `;
  card.querySelector('.wiz-close-btn')?.addEventListener('click', close);
  card.querySelector('.btn-primary')?.addEventListener('click', close);
  openModalWithMotion(modalRoot, card);
}

async function handleInstallRequest() {
  if (deferredInstallPrompt) {
    try {
      deferredInstallPrompt.prompt();
      const res = await deferredInstallPrompt.userChoice;
      deferredInstallPrompt = null;
      if (res?.outcome === 'accepted') {
        showToast('홈 화면에 PLOT 앱을 설치했어요!');
      }
      return;
    } catch {
      /* fallback to guide */
    }
  }
  openInstallGuideModal();
}

const homeView = createHomeView({
  rootEl: homeRoot,
  store,
  mapController,
  onInstallRequest: handleInstallRequest,
});

const wizardView = createWizardView({
  rootEl: wizardRoot,
  store,
  mapController,
  onCourseReady: handleCourseReady,
  onToast: showToast,
});

const pickView = createPickView({
  rootEl: pickRoot,
  store,
  mapController,
  onPoolReady: handlePickPoolReady,
  onToast: showToast,
});

const timelineSheet = createTimelineSheet({
  rootEl: timelineRoot,
  store,
  mapController,
});

function syncChrome(state) {
  const isLight = state.theme !== 'dark';
  document.documentElement.dataset.theme = state.theme;
  if (themeMeta) themeMeta.setAttribute('content', isLight ? '#F7F6F2' : '#0E0E10');
  window.PlotSystemBars?.setLightStatusBar?.(isLight);
  themeIcon.textContent = isLight ? '☾' : '☀';

  const isCourse = state.mode === 'course' && Boolean(state.course);
  btnNewCourse.hidden = state.mode !== 'course';
  btnShareOpen.hidden = !isCourse;
  btnFitCourse.hidden = !isCourse;
  headerBadge.hidden = true;

  const sheetH = state.sheetSnap === 'collapsed'
    ? 130
    : state.sheetSnap === 'expanded'
      ? window.innerHeight * 0.84
      : window.innerHeight * 0.48;
  const bottomInset =
    state.mode === 'home'
      ? window.innerHeight * 0.56
      : state.mode === 'pick'
        ? window.innerHeight * 0.56
        : state.mode === 'wizard'
          ? window.innerHeight * 0.46
          : sheetH;

  mapController.setBottomPadding(bottomInset);
  mapController.setTheme(state.theme);
  mapController.render({
    mode: state.mode,
    wizardCenter: state.wizard.center,
    wizardRadiusMeters: state.wizard.radiusMeters,
    course: state.course,
    legs: state.legs,
    activeStopId: state.activeStopId,
    expandedBackupStopId: state.expandedBackupStopId,
    pick: state.pick,
  });

  if (prevMode !== 'course' && state.mode === 'course' && state.course) {
    mapController.fitCourse(state.course);
  } else if (prevMode !== 'home' && state.mode === 'home' && state.course) {
    mapController.fitCourse(state.course);
  }
  prevMode = state.mode;
}

store.subscribe(syncChrome);

btnNewCourse.addEventListener('click', () => {
  store.openWizard(1);
  mapController.flyTo(store.getState().wizard.center, 14.1, 28);
});

btnHomeLogo.addEventListener('click', () => {
  if (store.getState().mode !== 'home') store.openHome();
  else mapController.fitCourse(store.getState().course);
});

btnThemeToggle.addEventListener('click', () => {
  const next = store.getState().theme === 'dark' ? 'light' : 'dark';
  store.setTheme(next, true);
});

btnFitCourse.addEventListener('click', () => {
  mapController.fitCourse(store.getState().course);
});

btnShareOpen.addEventListener('click', () => {
  openShareModal({ modalRoot, store, mapController, onToast: showToast });
});

btnSettingsOpen.addEventListener('click', () => {
  openSettingsModal({ modalRoot, store, onToast: showToast });
});

// 클립보드 자동 감지: 코스 JSON(plot.v1) + 10곳+ 추천 JSON(plot.pick.v1) 모두 지원
let lastPromptedClip = '';
async function checkClipboard() {
  const mode = store.getState().mode;
  if (mode !== 'wizard' && mode !== 'pick') return;
  if (!navigator.clipboard?.readText) return;
  try {
    const text = await navigator.clipboard.readText();
    if (!text || text === lastPromptedClip) return;

    const isPick = hasPickSignature(text);
    const isCourse = hasPlotSignature(text);
    if (!isPick && !isCourse) return;

    lastPromptedClip = text;
    clipboardToast.innerHTML = '';
    const msg = document.createElement('span');
    msg.style.fontSize = '13px';
    msg.style.fontWeight = '700';
    msg.textContent = isPick ? '복사한 10곳+ 추천 목록을 찾았어요!' : '방금 복사한 코스를 찾았어요!';
    const btn = document.createElement('button');
    btn.className = 'backup-swap-btn';
    btn.type = 'button';
    btn.textContent = isPick ? '아키네이터 시작 →' : '바로 지도에 그리기 →';
    btn.onclick = async () => {
      clipboardToast.hidden = true;
      try {
        if (isPick) {
          await pickView.applyPastedPool(text);
          showToast('추천 목록으로 아키네이터를 시작했어요!');
        } else {
          await wizardView.applyPastedText(text);
          showToast('클립보드 코스를 지도에 그렸어요!');
        }
      } catch (err) {
        showToast(err.message);
      }
    };
    clipboardToast.append(msg, btn);
    const wasHidden = clipboardToast.hidden;
    clipboardToast.hidden = false;
    if (wasHidden) triggerLayerEnter(clipboardToast, 'is-toast-entering', 260);
  } catch {
    /* 권한 미허용 시 패스 */
  }
}

window.addEventListener('focus', checkClipboard);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) checkClipboard();
});

// 부팅
(async function boot() {
  initTossMiniApp({ store, closeModal: () => closeModalWithMotion(modalRoot) });
  const initial = store.getState();
  syncChrome(initial);
  homeView.render();
  timelineSheet.render();
  wizardView.render();
  pickView.render();

  const startCenter = initial.course?.meta?.center || initial.wizard.center;
  await mapController.init({ center: startCenter, theme: initial.theme });
  mapController.fitCourse(initial.course);
  store.refreshRoutes();

  if ('serviceWorker' in navigator) {
    if (window.Capacitor?.isNativePlatform?.() || isTossMiniApp()) {
      navigator.serviceWorker.getRegistrations()
        .then((regs) => regs.forEach((r) => r.unregister()))
        .catch(() => {});
    } else {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }
})();
