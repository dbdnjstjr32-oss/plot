import test from 'node:test';
import assert from 'node:assert/strict';

import { buildPlotPrompt } from '../src/ai/prompt-builder.js';
import { parseCourseResponse, hasPlotSignature } from '../src/ai/course-parser.js';
import { buildPickPrompt } from '../src/ai/pick-prompt.js';
import { parsePickResponse, hasPickSignature } from '../src/ai/pick-parser.js';
import { selectNextQuestion, applyAkinatorAnswer } from '../src/ai/akinator-engine.js';
import { estimateWalkFromStraight, computeImmediateCourseState, haversineMeters } from '../src/geo/routing.js';
import {
  DEFAULT_KAKAO_WORKER_URL,
  resolveKakaoWorkerUrl,
  buildKakaoBatchPayload,
  queryKakaoWorker,
} from '../src/geo/geocoder.js';
import { createStore } from '../src/state/store.js';
import { DEMO_SEONGSU_COURSE } from '../src/data/demo-seongsu.js';
import { DEMO_RESTAURANT_POOL, DEMO_CAFE_POOL } from '../src/data/demo-picks.js';

test('buildPlotPrompt embeds anchors, budget, mood tags, and plot.v1 markers', () => {
  const prompt = buildPlotPrompt({
    areaName: '성수·서울숲',
    center: { lat: 37.5445, lng: 127.0558 },
    radiusMeters: 1200,
    startTime: '18:30',
    endTime: '22:30',
    transportMode: 'walk',
    startPointName: '성수역 3번 출구',
    walkLimit: 'short',
    relationship: '썸·소개팅',
    budgetCap: 80000,
    anchors: ['능동미나리'],
    moodTags: ['#웨이팅극혐', '#구두신음'],
  });

  assert.match(prompt, /<<<PLOT_JSON_START>>>/);
  assert.match(prompt, /<<<PLOT_JSON_END>>>/);
  assert.match(prompt, /반경 1200m 이내/);
  assert.match(prompt, /능동미나리/);
  assert.match(prompt, /80,000원/);
  assert.match(prompt, /#구두신음/);
});

test('parseCourseResponse handles messy AI wrapper, smart quotes, comments, trailing commas, and cost strings', () => {
  const messy = `여기 성수동 코스입니다!
<<<PLOT_JSON_START>>>
{
  “schema”: “plot.v1”,
  "meta": {
    "title": "비 오는 성수 코스", // 설명 주석
    "area": "성수·서울숲",
    "timeWindow": { "start": "14:00", "end": "20:00" },
    "relationship": "연인",
  },
  "stops": [
    {
      "id": "stop_1",
      "timeStart": "14:00",
      "timeEnd": "15:30",
      "isAnchor": true,
      "main": {
        "name": "로우키 성수점",
        "category": "커피",
        "costPerPerson": "12,000원",
        "vibeNote": "핸드드립 // 깔끔함",
        "searchQuery": "서울 성동구 로우키",
        "approxLat": 37.5432,
        "approxLng": 127.0539,
      },
      "backups": [
        {
          "name": "메쉬커피",
          "category": "cafe",
          "costPerPerson": 8000,
          "searchQuery": "서울 성동구 메쉬커피",
          "approxLat": 37.5447,
          "approxLng": 127.0518
        }
      ],
    },
  ],
}
<<<PLOT_JSON_END>>>`;

  assert.equal(hasPlotSignature(messy), true);
  const parsed = parseCourseResponse(messy);
  assert.equal(parsed.isSample, false);
  assert.equal(parsed.stops.length, 1);
  assert.equal(parsed.stops[0].main.category, 'cafe');
  assert.equal(parsed.stops[0].main.costPerPerson, 12000);
  assert.equal(parsed.stops[0].main.vibeNote, '핸드드립 // 깔끔함');
});

test('estimateWalkFromStraight slows down when #구두신음 heelsMode is enabled', () => {
  const a = { lat: 37.5432, lng: 127.0539 };
  const b = { lat: 37.5465, lng: 127.0575 };
  const normal = estimateWalkFromStraight(a, b, false);
  const heels = estimateWalkFromStraight(a, b, true);

  assert.equal(normal.meters, heels.meters);
  assert.ok(normal.meters > 400);
  assert.ok(heels.minutes >= normal.minutes);
});

test('store starts in home mode, restores course theme on closeWizard, and swaps backups with locked times', () => {
  const store = createStore(DEMO_SEONGSU_COURSE);
  assert.equal(store.getState().mode, 'home');
  assert.equal(store.getState().theme, 'light');

  store.openWizard(2);
  store.patchWizard({ startTime: '18:30' });
  assert.equal(store.getState().theme, 'dark');

  store.closeWizard();
  assert.equal(store.getState().mode, 'course');
  assert.equal(store.getState().theme, 'light');

  const beforeStop1 = store.getState().course.stops[0];
  const beforeTotal = store.getState().metrics.totalBudgetPerPerson;
  const backup0 = beforeStop1.backups[0];
  const expectedDelta = backup0.costPerPerson - beforeStop1.main.costPerPerson;

  store.swapBackup('stop_1', 0);

  const afterState = store.getState();
  const afterStop1 = afterState.course.stops[0];
  assert.equal(afterStop1.main.name, backup0.name);
  assert.equal(afterStop1.backups[0].name, beforeStop1.main.name);
  assert.equal(afterStop1.timeStart, beforeStop1.timeStart);
  assert.equal(afterStop1.timeEnd, beforeStop1.timeEnd);
  assert.equal(afterState.lastSwapDelta.costDelta, expectedDelta);
  assert.equal(afterState.metrics.totalBudgetPerPerson, beforeTotal + expectedDelta);

  const recomputed = computeImmediateCourseState(afterState.course);
  assert.equal(afterState.metrics.totalBudgetPerPerson, recomputed.totalBudgetPerPerson);
});

test('buildPickPrompt and parsePickResponse support 10+ restaurant and cafe pools', () => {
  const pRest = buildPickPrompt({
    kind: 'restaurant',
    areaName: '성수·서울숲',
    radiusMeters: 500,
    mealTime: '점심',
    likes: ['한식', '국물·면'],
    dislikes: ['매운 거 X'],
  });
  assert.match(pRest, /<<<PLOT_PICK_START>>>/);
  assert.match(pRest, /10곳 이상/);
  assert.match(pRest, /500m 이내/);
  assert.match(pRest, /매운 거 X/);

  const pCafe = buildPickPrompt({
    kind: 'cafe',
    areaName: '연남·홍대',
    radiusMeters: 800,
    mealTime: '작업·카공',
    likes: ['작업·콘센트'],
    dislikes: ['시끄러운 곳 X'],
  });
  assert.match(pCafe, /카페/);
  assert.match(pCafe, /작업·콘센트/);

  const rawReply = `추천 리스트입니다!
<<<PLOT_PICK_START>>>
{
  "schema": "plot.pick.v1",
  "kind": "cafe",
  "meta": { "area": "연남·홍대", "radiusMeters": 800, "mealTime": "작업·카공" },
  "candidates": [
    {
      "id": "c1",
      "name": "연남 로스터스",
      "subCategory": "로스터리",
      "priceRange": "6천원대",
      "walkMin": 4,
      "signatureMenu": "필터커피",
      "vibeNote": "조용하고 콘센트 많음",
      "searchQuery": "서울 마포구 연남 로스터스",
      "approxLat": 37.562,
      "approxLng": 126.925,
      "traits": { "style": "로스터리", "quiet": true, "laptop": true, "dessert": false, "budget": "low" }
    }
  ]
}
<<<PLOT_PICK_END>>>`;

  assert.equal(hasPickSignature(rawReply), true);
  const parsed = parsePickResponse(rawReply);
  assert.equal(parsed.kind, 'cafe');
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].traits.laptop, true);
  assert.equal(parsed.candidates[0].traits.budget, 'low');
});

test('Akinator engine narrows 12-spot restaurant and cafe pools down to 1 winner cleanly with undo and anchor handoff', () => {
  for (const sample of [DEMO_RESTAURANT_POOL, DEMO_CAFE_POOL]) {
    let pool = [...sample.candidates];
    const asked = [];
    let guard = 0;
    while (pool.length > 1 && guard < 10) {
      const q = selectNextQuestion(pool, asked, sample.kind);
      if (!q) break;
      asked.push(q.id);
      pool = applyAkinatorAnswer(pool, q, 'yes');
      guard++;
    }
    assert.ok(pool.length >= 1 && pool.length <= 3, `Expected narrowed pool for ${sample.kind}, got ${pool.length}`);
  }

  const store = createStore(DEMO_SEONGSU_COURSE);
  store.startPickAkinator(DEMO_RESTAURANT_POOL);
  assert.equal(store.getState().pick.remaining.length, 12);

  const q1 = selectNextQuestion(store.getState().pick.remaining, [], 'restaurant');
  assert.ok(q1);
  store.answerPickQuestion(q1, 'yes');
  assert.ok(store.getState().pick.remaining.length < 12);

  store.undoPickAnswer();
  assert.equal(store.getState().pick.remaining.length, 12);

  store.choosePickWinner('r1');
  assert.equal(store.getState().pick.remaining.length, 1);
  const winner = store.getState().pick.remaining[0];

  store.startWizardWithAnchor({
    areaId: 'seongsu',
    areaName: '성수·서울숲',
    center: { lat: winner.lat, lng: winner.lng },
    anchorName: winner.name,
  });
  assert.equal(store.getState().mode, 'wizard');
  assert.equal(store.getState().wizard.anchors[0], winner.name);
});

test('pick-parser and course-parser recover Markdown-escaped brackets/underscores from mobile AI copy', () => {
  const escapedPick = `<<<PLOT\\_PICK\\_START>>>
{
  "schema": "plot.pick.v1",
  "kind": "restaurant",
  "meta": { "area": "청주 율량동", "radiusMeters": 800, "mealTime": "저녁" },
  "candidates": \\[
    {
      "id": "p\\_1",
      "name": "율량 국밥",
      "subCategory": "한식",
      "priceRange": "1.0\\~1.3만원",
      "walkMin": 4,
      "signatureMenu": "순대국밥",
      "vibeNote": "깔끔한 로컬 노포",
      "searchQuery": "청주 율량동 국밥",
      "approxLat": 36.665,
      "approxLng": 127.495,
      "traits": { "cuisine": "한식", "spicy": false, "soup": true, "heavy": true, "quiet": false, "quick": true, "dateMood": false, "soloOk": true, "alcohol": false, "budget": "low" }
    }
  \\]
} <<<PLOT\\_PICK\\_END>>>`;

  assert.equal(hasPickSignature(escapedPick), true);
  const parsed = parsePickResponse(escapedPick);
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].id, 'p_1');
  assert.equal(parsed.candidates[0].priceRange, '1.0~1.3만원');
  assert.equal(parsed.candidates[0].traits.soloOk, true);
});

test('both parsers show incomplete-response message when JSON is truncated mid-stream', () => {
  const truncatedPick = `<<<PLOT_PICK_START>>>
{
  "schema": "plot.pick.v1",
  "kind": "restaurant",
  "candidates": [
    { "id": "p1", "name": "성수 국밥"`;

  const truncatedCourse = `<<<PLOT_JSON_START>>>
{
  "schema": "plot.v1",
  "stops": [
    { "id": "stop_1", "main": { "name": "로우키"`;

  assert.throws(() => parsePickResponse(truncatedPick), /아직 답변이 완성되지 않았어요\. 다시 복사해 주세요\./);
  assert.throws(() => parseCourseResponse(truncatedCourse), /아직 답변이 완성되지 않았어요\. 다시 복사해 주세요\./);
});

test('geocoder connects default Kakao worker URL and formats Trailmark /api/geocode-batch payload', async () => {
  assert.equal(resolveKakaoWorkerUrl(''), DEFAULT_KAKAO_WORKER_URL);
  assert.equal(resolveKakaoWorkerUrl('off'), '');

  const places = [
    { name: '어니언 성수', searchQuery: '서울 성동구 어니언 성수', roadAddressHint: '서울 성동구', approxLat: 37.5445, approxLng: 127.0558 },
    { name: '엉뚱한 지점', searchQuery: '부산 해운대', approxLat: 37.5445, approxLng: 127.0558 },
  ];
  const payload = buildKakaoBatchPayload(places, { lat: 37.5445, lng: 127.0558 }, '성수·서울숲');
  assert.equal(payload.items[0].q, '어니언 성수');
  assert.equal(payload.items[0].fallbackQ, '서울 성동구 어니언 성수');
  assert.equal(payload.items[0].regionHint, '서울 성동구');
  assert.deepEqual(payload.bias, { center: { lat: 37.5445, lng: 127.0558 } });

  const prevFetch = globalThis.fetch;
  let capturedHeaders = null;
  globalThis.fetch = async (_url, opts) => {
    capturedHeaders = opts.headers;
    return {
      ok: true,
      json: async () => ({
        results: [
          { id: '0', hit: { name: '어니언 성수', address: '서울 성동구 아차산로9길 8', lat: 37.54476, lng: 127.05819, provider: 'kakao' } },
          { id: '1', hit: { name: '부산 지점', address: '부산 해운대구', lat: 35.1631, lng: 129.1635, provider: 'kakao' } },
        ],
      }),
    };
  };

  try {
    const map = await queryKakaoWorker('', places, { lat: 37.5445, lng: 127.0558 }, { regionHint: '성수·서울숲' });
    assert.equal(capturedHeaders['X-Trailmark-Client'], 'com.trailmark.app');
    assert.equal(map.get(places[0])?.lat, 37.54476);
    assert.equal(map.get(places[0])?.provider, 'kakao');
    assert.equal(map.has(places[1]), false);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('course-parser and geocoder block 10,000km AI coordinate typos (missing leading 1, swapped lat/lng, overseas outlier)', () => {
  const typoJson = `<<<PLOT_JSON_START>>>
{
  "schema": "plot.v1",
  "meta": { "title": "대흥동 코스", "area": "대전 대흥동" },
  "stops": [
    {
      "id": "stop_1",
      "timeStart": "11:30",
      "timeEnd": "13:00",
      "main": { "name": "소슬", "category": "cafe", "approxLat": 36.3265, "approxLng": 127.4265, "landmarkHint": "대전여자중학교 정문 인근" }
    },
    {
      "id": "stop_2",
      "timeStart": "13:10",
      "timeEnd": "14:30",
      "main": { "name": "경도 오타 카페", "category": "cafe", "approxLat": 36.3271, "approxLng": 27.4271 }
    },
    {
      "id": "stop_3",
      "timeStart": "14:40",
      "timeEnd": "16:00",
      "main": { "name": "위경도 뒤바뀜", "category": "dining", "approxLat": 127.4280, "approxLng": 36.3280 }
    },
    {
      "id": "stop_4",
      "timeStart": "16:10",
      "timeEnd": "17:30",
      "main": { "name": "해외 이상치", "category": "bar", "approxLat": 41.0082, "approxLng": 28.9784 }
    }
  ]
}
<<<PLOT_JSON_END>>>`;

  const center = { lat: 36.326, lng: 127.426 };
  const parsed = parseCourseResponse(typoJson, { area: '대전 대흥동', center });

  // 1) Missing leading '1' (27.4271 -> 127.4271) auto-recovered inside Daeheung-dong
  assert.ok(Math.abs(parsed.stops[1].main.lng - 127.4271) < 0.0001);
  // 2) Swapped lat/lng auto-recovered
  assert.ok(Math.abs(parsed.stops[2].main.lat - 36.328) < 0.0001);
  assert.ok(Math.abs(parsed.stops[2].main.lng - 127.428) < 0.0001);
  // 3) Istanbul/Turkey outlier rejected (approxLat null, temporary pin anchored to district center)
  assert.equal(parsed.stops[3].main.approxLat, null);
  assert.ok(haversineMeters(center, parsed.stops[3].main) < 100);

  // Total walk distance never explodes to 10,000km
  const calc = computeImmediateCourseState(parsed);
  assert.ok(calc.totalWalkMeters < 5000, `Unexpected walk meters: ${calc.totalWalkMeters}`);
});
