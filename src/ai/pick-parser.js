// plot.pick.v1 (10곳+ 식당/카페 추천 목록) 3단계 방어 파서 (마크다운 이스케이프 복구 + 이상치 좌표 차단 포함). 순수 함수.

import { isCoord, sanitizePlaceCoord, medianKoreaCenter } from '../geo/routing.js';

function unescapeMarkdownMeta(text) {
  return String(text ?? '')
    .replace(/\\([<>_[\]{}*~#.-])/g, '$1');
}

export function hasPickSignature(text) {
  const s = unescapeMarkdownMeta(text);
  return (
    s.includes('<<<PLOT_PICK_START>>>') ||
    /"schema"\s*:\s*"plot\.pick\.v1"/.test(s)
  );
}

function extractBlock(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';

  // 마크다운 이스케이프된 마커(<<<PLOT\_PICK\_START>>>, \<\<\<...)도 함께 허용
  const normalizedMarkers = text.replace(/\\([<>_])/g, '$1');
  const m = normalizedMarkers.match(/<<<PLOT_PICK_START>>>([\s\S]*?)<<<PLOT_PICK_END>>>/);
  if (m) return m[1].trim();

  const fence = normalizedMarkers.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) return fence[1].trim();

  const first = normalizedMarkers.indexOf('{');
  const last = normalizedMarkers.lastIndexOf('}');
  if (first >= 0 && last > first) return normalizedMarkers.slice(first, last + 1);
  return normalizedMarkers;
}

const VALID_JSON_ESCAPES = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u']);

/** 스마트 따옴표, 마크다운 이스케이프(\[ \] \_ \~ 등), 문자열 바깥 // 주석, 후행 쉼표 정리 */
function sanitizeJson(text) {
  const clean = text.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'");
  let out = '';
  let inStr = false;

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    const next = clean[i + 1];

    if (inStr) {
      if (ch === '\\' && next != null) {
        if (VALID_JSON_ESCAPES.has(next)) {
          out += ch + next;
        } else {
          // 마크다운 복사로 끼어든 비표준 이스케이프(\_, \[, \], \~, \-, \. 등)의 역슬래시 제거
          out += next;
        }
        i++;
        continue;
      }
      if (ch === '"') inStr = false;
      out += ch;
      continue;
    }

    // 문자열 바깥에서 마크다운 복사로 끼어든 역슬래시(\[, \], \{, \}, \_, \", 등) 제거
    if (ch === '\\' && next != null && /[[\]{}_,"':<>~*#.-]/.test(next)) {
      if (next === '"') inStr = true;
      out += next;
      i++;
      continue;
    }

    if (ch === '"') {
      inStr = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      while (i < clean.length && clean[i] !== '\n') i++;
      out += '\n';
      continue;
    }
    out += ch;
  }

  return out.replace(/,\s*([}\]])/g, '$1').trim();
}

function toBool(v) {
  if (typeof v === 'boolean') return v;
  const s = String(v ?? '').toLowerCase();
  return s === 'true' || s === 'yes' || s === '1' || s === '예';
}

function normalizeBudget(v) {
  const s = String(v ?? '').toLowerCase();
  if (s.includes('low') || s.includes('저') || s.includes('가성비')) return 'low';
  if (s.includes('high') || s.includes('고') || s.includes('프리미엄')) return 'high';
  return 'mid';
}

function normalizeTraits(raw, kind) {
  const t = raw && typeof raw === 'object' ? raw : {};
  if (kind === 'cafe') {
    return {
      style: String(t.style || '감성·느좋').trim(),
      dessert: toBool(t.dessert),
      specialty: toBool(t.specialty),
      quiet: toBool(t.quiet),
      laptop: toBool(t.laptop),
      spacious: toBool(t.spacious),
      view: toBool(t.view),
      decaf: toBool(t.decaf),
      budget: normalizeBudget(t.budget),
    };
  }
  return {
    cuisine: String(t.cuisine || '한식').trim(),
    spicy: toBool(t.spicy),
    soup: toBool(t.soup),
    heavy: toBool(t.heavy),
    quiet: toBool(t.quiet),
    quick: toBool(t.quick),
    dateMood: toBool(t.dateMood),
    soloOk: toBool(t.soloOk),
    alcohol: toBool(t.alcohol),
    budget: normalizeBudget(t.budget),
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

export function parsePickResponse(rawText, fallback = {}) {
  if (isTruncatedJson(rawText, '<<<PLOT_PICK_START>>>', '<<<PLOT_PICK_END>>>')) {
    throw new Error('아직 답변이 완성되지 않았어요. 다시 복사해 주세요.');
  }

  const extracted = extractBlock(rawText);
  if (!extracted) throw new Error('붙여넣은 텍스트에서 추천 목록 JSON을 찾지 못했어요.');

  let parsed;
  try {
    parsed = JSON.parse(sanitizeJson(extracted));
  } catch (err) {
    if (/Unexpected end|Unterminated/i.test(String(err.message))) {
      throw new Error('아직 답변이 완성되지 않았어요. 다시 복사해 주세요.');
    }
    throw new Error(`추천 JSON을 읽지 못했어요. (${err.message})`);
  }

  const list = Array.isArray(parsed?.candidates) ? parsed.candidates : [];
  if (!list.length) throw new Error('추천 목록(candidates)이 비어 있어요.');

  const kind = parsed.kind === 'cafe' || fallback.kind === 'cafe' ? 'cafe' : 'restaurant';
  const meta = parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : {};
  const area = String(meta.area || fallback.area || '성수·서울숲').trim();
  const anchorCenter = isCoord(fallback.center) ? fallback.center : medianKoreaCenter(list);

  const candidates = list.map((item, idx) => {
    const sanitized = sanitizePlaceCoord(item?.lat ?? item?.approxLat, item?.lng ?? item?.approxLng, anchorCenter, 12000);
    const hasCoord = Boolean(sanitized);
    const name = String(item?.name || `추천 장소 ${idx + 1}`).trim();
    return {
      id: String(item?.id || `p_${idx + 1}`),
      name,
      subCategory: String(item?.subCategory || (kind === 'cafe' ? '카페' : '식당')).trim(),
      priceRange: String(item?.priceRange || '1~2만원대').trim(),
      walkMin: Math.max(1, Number(item?.walkMin) || 5),
      signatureMenu: String(item?.signatureMenu || '').trim(),
      vibeNote: String(item?.vibeNote || '').trim(),
      searchQuery: String(item?.searchQuery || `${area} ${name}`).trim(),
      landmarkHint: String(item?.landmarkHint || '').trim(),
      approxLat: hasCoord ? sanitized.lat : null,
      approxLng: hasCoord ? sanitized.lng : null,
      lat: hasCoord ? sanitized.lat : (isCoord(anchorCenter) ? anchorCenter.lat : null),
      lng: hasCoord ? sanitized.lng : (isCoord(anchorCenter) ? anchorCenter.lng : null),
      geocodeStatus: hasCoord ? 'approx' : 'pending',
      traits: normalizeTraits(item?.traits, kind),
    };
  });

  return {
    schema: 'plot.pick.v1',
    isSample: false,
    kind,
    meta: {
      area,
      center: anchorCenter ?? null,
      radiusMeters: Number(meta.radiusMeters) || Number(fallback.radiusMeters) || 800,
      mealTime: String(meta.mealTime || fallback.mealTime || (kind === 'cafe' ? '대화·데이트' : '저녁')),
    },
    candidates,
  };
}
