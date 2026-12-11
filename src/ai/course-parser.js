// AI가 돌려준 plot.v1 JSON을 3단계 방어로 추출·살균·정규화한다 (마크다운 이스케이프 복구 + 이상치 좌표 차단 포함). 순수 함수.

import { isCoord, sanitizePlaceCoord, medianKoreaCenter } from '../geo/routing.js';

const VALID_CATEGORIES = new Set(['cafe', 'dining', 'bar', 'walk', 'culture']);
const VALID_JSON_ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u']);

function unescapeMarkdownMeta(text) {
  return String(text ?? '').replace(/\\([<>_[\]{}*~#.-])/g, '$1');
}

export function hasPlotSignature(text) {
  const s = unescapeMarkdownMeta(text);
  return (
    s.includes('<<<PLOT_JSON_START>>>') ||
    /"schema"\s*:\s*"plot\.v1"/.test(s)
  );
}

/** 1단계: 마커/코드펜스/중괄호 우선 추출 */
function extractJsonBlock(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';

  const normalizedMarkers = text.replace(/\\([<>_])/g, '$1');
  const markerMatch = normalizedMarkers.match(/<<<PLOT_JSON_START>>>([\s\S]*?)<<<PLOT_JSON_END>>>/);
  if (markerMatch) return markerMatch[1].trim();

  const fenceMatch = normalizedMarkers.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) return fenceMatch[1].trim();

  const first = normalizedMarkers.indexOf('{');
  const last = normalizedMarkers.lastIndexOf('}');
  if (first >= 0 && last > first) return normalizedMarkers.slice(first, last + 1);
  return normalizedMarkers;
}

/** 2단계: 스마트 따옴표, 마크다운 이스케이프(\[ \] \_ \~ 등), 문자열 바깥 // 주석, 후행 쉼표 제거 */
function sanitizeJsonText(text) {
  const out = text
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2018\u2019]/g, "'");

  let result = '';
  let inString = false;

  for (let i = 0; i < out.length; i++) {
    const ch = out[i];
    const next = out[i + 1];

    if (inString) {
      if (ch === '\\' && next != null) {
        if (VALID_JSON_ESCAPES.has(next)) {
          result += ch + next;
        } else {
          result += next;
        }
        i++;
        continue;
      }
      if (ch === '"') inString = false;
      result += ch;
      continue;
    }

    if (ch === '\\' && next != null && /[[\]{}_,"':<>~*#.-]/.test(next)) {
      if (next === '"') inString = true;
      result += next;
      i++;
      continue;
    }

    if (ch === '"') {
      inString = true;
      result += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < out.length && out[i] !== '\n') i++;
      result += '\n';
      continue;
    }
    result += ch;
  }

  return result.replace(/,\s*([}\]])/g, '$1').trim();
}

function parseCostNumber(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.max(0, Math.round(value));
  const digits = String(value ?? '').replace(/[^\d]/g, '');
  return digits ? Number(digits) : 0;
}

function normalizeCategory(cat) {
  const c = String(cat ?? '').trim().toLowerCase();
  if (VALID_CATEGORIES.has(c)) return c;
  if (c.includes('caf') || c.includes('커피') || c.includes('디저트')) return 'cafe';
  if (c.includes('bar') || c.includes('pub') || c.includes('술') || c.includes('와인')) return 'bar';
  if (c.includes('walk') || c.includes('산책') || c.includes('공원')) return 'walk';
  if (c.includes('cult') || c.includes('전시') || c.includes('미술') || c.includes('소품')) return 'culture';
  return 'dining';
}

function normalizePlace(raw, fallbackArea, anchorCenter = null) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const sanitized = sanitizePlaceCoord(p.lat ?? p.approxLat, p.lng ?? p.approxLng, anchorCenter, 12000);
  const hasCoord = Boolean(sanitized);
  const name = String(p.name ?? '추천 장소').trim() || '추천 장소';

  return {
    name,
    category: normalizeCategory(p.category),
    costPerPerson: parseCostNumber(p.costPerPerson ?? p.cost),
    vibeNote: String(p.vibeNote ?? p.note ?? '').trim(),
    searchQuery: String(p.searchQuery ?? `${fallbackArea} ${name}`).trim(),
    roadAddressHint: String(p.roadAddressHint ?? '').trim(),
    landmarkHint: String(p.landmarkHint ?? '').trim(),
    approxLat: hasCoord ? sanitized.lat : null,
    approxLng: hasCoord ? sanitized.lng : null,
    lat: hasCoord ? sanitized.lat : (isCoord(anchorCenter) ? anchorCenter.lat : null),
    lng: hasCoord ? sanitized.lng : (isCoord(anchorCenter) ? anchorCenter.lng : null),
    geocodeStatus: hasCoord ? 'approx' : 'pending',
  };
}

function isTruncatedJson(raw, startTag, endTag) {
  const norm = String(raw ?? '').replace(/\\([<>_[\]{}])/g, '$1').trim();
  if (!norm) return false;
  if (norm.includes(startTag) && !norm.includes(endTag)) return true;

  const firstBrace = norm.indexOf('{');
  if (firstBrace < 0) return false;
  let braces = 0;
  let brackets = 0;
  let inStr = false;
  let esc = false;
  for (let i = firstBrace; i < norm.length; i++) {
    const ch = norm[i];
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
      continue;
    }
    if (ch === '"') inStr = true;
    else if (ch === '{') braces++;
    else if (ch === '}') braces--;
    else if (ch === '[') brackets++;
    else if (ch === ']') brackets--;
  }
  return inStr || braces > 0 || brackets > 0;
}

export function parseCourseResponse(rawText, fallbackMeta = {}) {
  if (isTruncatedJson(rawText, '<<<PLOT_JSON_START>>>', '<<<PLOT_JSON_END>>>')) {
    throw new Error('아직 답변이 완성되지 않았어요. 다시 복사해 주세요.');
  }

  const extracted = extractJsonBlock(rawText);
  if (!extracted) throw new Error('붙여넣은 텍스트에서 코스 JSON을 찾지 못했어요.');

  let parsed;
  try {
    parsed = JSON.parse(sanitizeJsonText(extracted));
  } catch (err) {
    if (/Unexpected end|Unterminated/i.test(String(err.message))) {
      throw new Error('아직 답변이 완성되지 않았어요. 다시 복사해 주세요.');
    }
    throw new Error(`코스 JSON 형식을 읽지 못했어요. (${err.message})`);
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.stops) || parsed.stops.length === 0) {
    throw new Error('코스 데이터에 stops 목록이 비어 있습니다.');
  }

  const meta = parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {};
  const area = String(meta.area ?? fallbackMeta.area ?? '성수·서울숲').trim();

  const rawPlaces = [];
  for (const s of parsed.stops) {
    if (s?.main ?? s) rawPlaces.push(s?.main ?? s);
    for (const b of Array.isArray(s?.backups) ? s.backups : []) rawPlaces.push(b);
  }
  const anchorCenter = isCoord(fallbackMeta.center) ? fallbackMeta.center : medianKoreaCenter(rawPlaces);

  const stops = parsed.stops.map((s, idx) => {
    const main = normalizePlace(s?.main ?? s, area, anchorCenter);
    const backupsRaw = Array.isArray(s?.backups) ? s.backups : [];
    const backups = backupsRaw.slice(0, 2).map((b) => normalizePlace(b, area, anchorCenter));
    return {
      id: String(s?.id || `stop_${idx + 1}`),
      timeStart: String(s?.timeStart || ''),
      timeEnd: String(s?.timeEnd || ''),
      durationMin: Number(s?.durationMin) || 90,
      isAnchor: Boolean(s?.isAnchor),
      main,
      backups,
    };
  });

  return {
    schema: 'plot.v1',
    isSample: false,
    sourceLabel: 'AI 생성 코스',
    meta: {
      title: String(meta.title || `${area} 데이트 코스`).trim(),
      area,
      center: anchorCenter ?? null,
      timeWindow: {
        start: String(meta.timeWindow?.start || fallbackMeta.startTime || stops[0]?.timeStart || '14:00'),
        end: String(meta.timeWindow?.end || fallbackMeta.endTime || stops[stops.length - 1]?.timeEnd || '21:00'),
      },
      relationship: String(meta.relationship || fallbackMeta.relationship || '연인'),
      heelsMode: Boolean(fallbackMeta.heelsMode),
      startPoint: fallbackMeta.startPoint ?? null,
    },
    stops,
  };
}
