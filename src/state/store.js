// 단일 상태 스토어: 메인 홈, 데이트 코스, 5단계 위저드, 식당/카페 아키네이터, 영속화.

import { DISTRICTS } from '../data/districts.js';
import { DEMO_SEONGSU_COURSE } from '../data/demo-seongsu.js';
import {
  computeImmediateCourseState,
  resolveLegRoute,
  isCoord,
  sanitizePlaceCoord,
  medianKoreaCenter,
} from '../geo/routing.js';
import { applyAkinatorAnswer } from '../ai/akinator-engine.js';

const COURSE_STORAGE_KEY = 'plot.course.v1';
const SETTINGS_STORAGE_KEY = 'plot.settings.v1';

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function healCourseCoords(course) {
  if (!course?.stops?.length) return course;
  const all = [];
  for (const s of course.stops) {
    if (s.main) all.push(s.main);
    for (const b of s.backups || []) all.push(b);
  }
  const anchor = isCoord(course.meta?.center) ? course.meta.center : medianKoreaCenter(all);
  if (!anchor) return course;
  for (const p of all) {
    const fixed = sanitizePlaceCoord(p.lat ?? p.approxLat, p.lng ?? p.approxLng, anchor, 12000);
    if (fixed) {
      p.lat = fixed.lat;
      p.lng = fixed.lng;
    } else {
      p.lat = anchor.lat;
      p.lng = anchor.lng;
      p.approxLat = null;
      p.approxLng = null;
      p.geocodeStatus = 'approx';
    }
  }
  return course;
}

function loadSavedCourse() {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(COURSE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.stops) && parsed.stops.length ? healCourseCoords(parsed) : null;
  } catch {
    return null;
  }
}

function loadSettings() {
  try {
    if (typeof localStorage === 'undefined') return { byokProvider: 'gemini', byokKey: '', kakaoWorkerUrl: '' };
    const raw = JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) || '{}');
    return {
      byokProvider: raw.byokProvider === 'openai' ? 'openai' : 'gemini',
      byokKey: String(raw.byokKey || ''),
      kakaoWorkerUrl: String(raw.kakaoWorkerUrl || ''),
    };
  } catch {
    return { byokProvider: 'gemini', byokKey: '', kakaoWorkerUrl: '' };
  }
}

export function createStore(initialCourse = null) {
  const d0 = DISTRICTS[0];
  const saved = initialCourse ?? loadSavedCourse() ?? clone(DEMO_SEONGSU_COURSE);

  let state = {
    mode: 'home', // 'home' | 'course' | 'wizard' | 'pick'
    theme: 'light', // 'light' | 'dark'
    themeManualOverride: false,
    wizardStep: 1, // 1..5
    wizard: {
      areaId: d0.id,
      areaName: d0.name,
      center: { ...d0.center },
      radiusMeters: 600,
      startTime: '14:00',
      endTime: '20:30',
      transportMode: 'walk',
      walkLimit: 'normal',
      startPointName: d0.startStation.name,
      startPoint: { ...d0.startStation },
      anchors: [],
      relationship: '연인',
      budgetCap: 50000,
      moodTags: [],
      extraNote: '',
      promptGenerated: false,
    },
    pick: {
      kind: 'restaurant', // 'restaurant' | 'cafe'
      stage: 'setup',     // 'setup' | 'akinator'
      setupStep: 1,       // 1..5
      areaId: d0.id,
      areaName: d0.name,
      center: { ...d0.center },
      radiusMeters: 800,
      mealTime: '저녁',
      likes: [],
      dislikes: [],
      pool: null,
      remaining: [],
      askedIds: [],
      history: [],
    },
    course: saved,
    activeStopId: saved?.stops?.[0]?.id ?? null,
    expandedBackupStopId: null,
    sheetSnap: 'half',
    lastSwapDelta: null,
    legs: [],
    metrics: { totalWalkMeters: 0, totalWalkMinutes: 0, totalBudgetPerPerson: 0 },
    settings: loadSettings(),
    showOnboardingTip: Boolean(saved?.isSample),
  };

  const listeners = new Set();
  let routeVersion = 0;

  function recomputeImmediate() {
    const calc = computeImmediateCourseState(state.course);
    state.legs = calc.legs;
    state.metrics = {
      totalWalkMeters: calc.totalWalkMeters,
      totalWalkMinutes: calc.totalWalkMinutes,
      totalBudgetPerPerson: calc.totalBudgetPerPerson,
    };
  }

  function persistCourse() {
    try {
      if (typeof localStorage !== 'undefined' && state.course) {
        localStorage.setItem(COURSE_STORAGE_KEY, JSON.stringify(state.course));
      }
    } catch {
      /* ignore */
    }
  }

  function emit() {
    for (const fn of listeners) fn(state);
  }

  function resolveCourseTheme(course) {
    if (state.themeManualOverride) return state.theme;
    const startHour = Number(String(course?.meta?.timeWindow?.start || '').split(':')[0]);
    if (Number.isFinite(startHour)) return startHour >= 18 ? 'dark' : 'light';
    return 'light';
  }

  async function refreshOsrmLegs() {
    const version = ++routeVersion;
    const stops = state.course?.stops ?? [];
    const heelsMode = Boolean(state.course?.meta?.heelsMode);
    if (stops.length < 2) return;

    const updatedLegs = [...state.legs];
    for (let i = 1; i < stops.length; i++) {
      const leg = await resolveLegRoute(stops[i - 1].main, stops[i].main, heelsMode);
      if (version !== routeVersion) return;
      if (leg) updatedLegs[i - 1] = { fromIndex: i - 1, toIndex: i, ...leg };
    }
    state.legs = updatedLegs;
    state.metrics = {
      ...state.metrics,
      totalWalkMeters: updatedLegs.reduce((s, l) => s + (l?.meters || 0), 0),
      totalWalkMinutes: updatedLegs.reduce((s, l) => s + (l?.minutes || 0), 0),
    };
    emit();
  }

  recomputeImmediate();

  return {
    getState: () => state,
    subscribe(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    setTheme(theme, manual = false) {
      state = { ...state, theme: theme === 'dark' ? 'dark' : 'light', themeManualOverride: manual };
      emit();
    },
    openHome() {
      state = { ...state, mode: 'home', theme: resolveCourseTheme(state.course) };
      emit();
    },
    openCourse() {
      state = { ...state, mode: 'course', theme: resolveCourseTheme(state.course) };
      emit();
    },
    openWizard(step = 1) {
      state = { ...state, mode: 'wizard', wizardStep: step };
      emit();
    },
    closeWizard() {
      state = { ...state, mode: 'course', theme: resolveCourseTheme(state.course) };
      emit();
    },
    setWizardStep(step) {
      state = { ...state, wizardStep: Math.max(1, Math.min(5, step)) };
      emit();
    },
    patchWizard(patch) {
      const nextWizard = { ...state.wizard, ...patch };
      let nextTheme = state.theme;
      if (!state.themeManualOverride && patch.startTime) {
        const hour = Number(String(patch.startTime).split(':')[0]);
        if (Number.isFinite(hour)) nextTheme = hour >= 18 ? 'dark' : 'light';
      }
      state = { ...state, wizard: nextWizard, theme: nextTheme };
      emit();
    },
    startWizardWithAnchor({ areaId, areaName, center, anchorName }) {
      const existing = state.wizard.anchors.filter((a) => a !== anchorName);
      const nextAnchors = [anchorName, ...existing].slice(0, 2);
      state = {
        ...state,
        mode: 'wizard',
        wizardStep: 2,
        wizard: {
          ...state.wizard,
          areaId: areaId || state.wizard.areaId,
          areaName: areaName || state.wizard.areaName,
          center: center ? { ...center } : state.wizard.center,
          anchors: nextAnchors,
        },
      };
      emit();
    },
    // ---------- 사이드 기능: 식당/카페 아키네이터 ----------
    openPick(kind = 'restaurant') {
      const k = kind === 'cafe' ? 'cafe' : 'restaurant';
      const changedKind = state.pick.kind !== k;
      state = {
        ...state,
        mode: 'pick',
        pick: {
          ...state.pick,
          kind: k,
          stage: changedKind ? 'setup' : state.pick.stage,
          setupStep: changedKind ? 1 : state.pick.setupStep,
          mealTime: changedKind ? (k === 'cafe' ? '대화·데이트' : '저녁') : state.pick.mealTime,
          likes: changedKind ? [] : state.pick.likes,
          dislikes: changedKind ? [] : state.pick.dislikes,
        },
      };
      emit();
    },
    setPickKind(kind) {
      const k = kind === 'cafe' ? 'cafe' : 'restaurant';
      if (state.pick.kind === k) return;
      state = {
        ...state,
        pick: {
          ...state.pick,
          kind: k,
          stage: 'setup',
          setupStep: 1,
          mealTime: k === 'cafe' ? '대화·데이트' : '저녁',
          likes: [],
          dislikes: [],
          pool: null,
          remaining: [],
          askedIds: [],
          history: [],
        },
      };
      emit();
    },
    setPickSetupStep(step) {
      state = {
        ...state,
        pick: {
          ...state.pick,
          stage: 'setup',
          setupStep: Math.max(1, Math.min(5, step)),
        },
      };
      emit();
    },
    patchPick(patch) {
      state = { ...state, pick: { ...state.pick, ...patch } };
      emit();
    },
    startPickAkinator(pool) {
      const cloned = clone(pool);
      state = {
        ...state,
        mode: 'pick',
        pick: {
          ...state.pick,
          kind: cloned.kind === 'cafe' ? 'cafe' : 'restaurant',
          stage: 'akinator',
          pool: cloned,
          remaining: clone(cloned.candidates || []),
          askedIds: [],
          history: [],
        },
      };
      emit();
    },
    answerPickQuestion(question, answer) {
      const p = state.pick;
      const nextRemaining = applyAkinatorAnswer(p.remaining, question, answer);
      const snapshot = {
        remaining: clone(p.remaining),
        askedIds: [...p.askedIds],
      };
      state = {
        ...state,
        pick: {
          ...p,
          remaining: nextRemaining,
          askedIds: [...p.askedIds, question.id],
          history: [...p.history, snapshot],
        },
      };
      emit();
    },
    undoPickAnswer() {
      const p = state.pick;
      if (!p.history.length) return;
      const prev = p.history[p.history.length - 1];
      state = {
        ...state,
        pick: {
          ...p,
          remaining: prev.remaining,
          askedIds: prev.askedIds,
          history: p.history.slice(0, -1),
        },
      };
      emit();
    },
    choosePickWinner(candidateId) {
      const p = state.pick;
      const hit = p.remaining.find((c) => c.id === candidateId);
      if (!hit) return;
      const snapshot = {
        remaining: clone(p.remaining),
        askedIds: [...p.askedIds],
      };
      state = {
        ...state,
        pick: {
          ...p,
          remaining: [hit],
          history: [...p.history, snapshot],
        },
      };
      emit();
    },
    restartPickAkinator() {
      const p = state.pick;
      if (!p.pool?.candidates?.length) return;
      state = {
        ...state,
        pick: {
          ...p,
          stage: 'akinator',
          remaining: clone(p.pool.candidates),
          askedIds: [],
          history: [],
        },
      };
      emit();
    },
    resetPickToSetup() {
      state = {
        ...state,
        pick: {
          ...state.pick,
          stage: 'setup',
          setupStep: 1,
        },
      };
      emit();
    },
    // ---------- 코스 타임라인 ----------
    setSheetSnap(snap) {
      state = { ...state, sheetSnap: snap };
      emit();
    },
    setActiveStop(stopId) {
      state = { ...state, activeStopId: stopId };
      emit();
    },
    toggleBackupDrawer(stopId) {
      const nextExpanded = state.expandedBackupStopId === stopId ? null : stopId;
      state = {
        ...state,
        activeStopId: stopId,
        expandedBackupStopId: nextExpanded,
        showOnboardingTip: false,
      };
      emit();
    },
    setCourse(newCourse, { autoTheme = true } = {}) {
      const cloned = clone(newCourse);
      const nextTheme = autoTheme ? resolveCourseTheme(cloned) : state.theme;
      state = {
        ...state,
        mode: 'course',
        theme: nextTheme,
        course: cloned,
        activeStopId: cloned?.stops?.[0]?.id ?? null,
        expandedBackupStopId: null,
        lastSwapDelta: null,
        showOnboardingTip: Boolean(cloned?.isSample),
      };
      recomputeImmediate();
      persistCourse();
      emit();
      refreshOsrmLegs();
    },
    swapBackup(stopId, backupIndex) {
      if (!state.course?.stops) return;
      const stops = clone(state.course.stops);
      const idx = stops.findIndex((s) => s.id === stopId);
      if (idx < 0) return;
      const stop = stops[idx];
      if (!Array.isArray(stop.backups) || !stop.backups[backupIndex]) return;

      const prevMain = stop.main;
      const nextMain = stop.backups[backupIndex];
      const nextBackups = [...stop.backups];
      nextBackups[backupIndex] = prevMain;

      stops[idx] = { ...stop, main: nextMain, backups: nextBackups };
      const costDelta = (Number(nextMain.costPerPerson) || 0) - (Number(prevMain.costPerPerson) || 0);

      const prevAt = Date.now();
      state = {
        ...state,
        course: { ...state.course, stops },
        activeStopId: stopId,
        expandedBackupStopId: null,
        showOnboardingTip: false,
        lastSwapDelta: {
          stopId,
          costDelta,
          placeName: nextMain.name,
          at: prevAt,
        },
      };
      recomputeImmediate();
      persistCourse();
      emit();
      refreshOsrmLegs();
      setTimeout(() => {
        if (state.lastSwapDelta?.at === prevAt) {
          state = { ...state, lastSwapDelta: null };
          emit();
        }
      }, 4500);
    },
    updateSettings(patch) {
      const next = { ...state.settings, ...patch };
      state = { ...state, settings: next };
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(next));
        }
      } catch {
        /* ignore */
      }
      emit();
    },
    resetToSample() {
      this.setCourse(clone(DEMO_SEONGSU_COURSE));
    },
    refreshRoutes: refreshOsrmLegs,
    notifyChange: () => {
      recomputeImmediate();
      persistCourse();
      emit();
    },
  };
}
