// 장소 지오코딩: Trailmark 카카오 지오코드 워커(기본 연결) + Nominatim(OSM) 폴백 + 이상치 컷 + approx 유지.

import { haversineMeters, isCoord, sanitizePlaceCoord } from './routing.js';

export const DEFAULT_KAKAO_WORKER_URL = 'https://trailmark-geocode-proxy.kr-b2b-73d81e751b.workers.dev';
const KAKAO_CLIENT_ID = 'com.trailmark.app';
const NOMINATIM_URL = 'https://nominatim.openstreetmap.org/search';
const MAX_OUTLIER_METERS = 4500;
const BATCH_CHUNK_SIZE = 25;

export function resolveKakaoWorkerUrl(customUrl) {
  const trimmed = String(customUrl ?? '').trim();
  if (trimmed.toLowerCase() === 'off') return '';
  return trimmed || DEFAULT_KAKAO_WORKER_URL;
}

function viewboxAround(center, delta = 0.025) {
  const left = (center.lng - delta).toFixed(5);
  const right = (center.lng + delta).toFixed(5);
  const top = (center.lat + delta).toFixed(5);
  const bottom = (center.lat - delta).toFixed(5);
  return `${left},${top},${right},${bottom}`;
}

function scoreCandidate(item, roadHint) {
  const addr = String(item.display_name || '').toLowerCase();
  if (!roadHint) return 0;
  const tokens = roadHint
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length >= 2 && !['서울', '부산', '성동구', '마포구', '중구', '용산구', '강남구'].includes(t));
  let score = 0;
  for (const t of tokens) {
    if (addr.includes(t)) score += 1;
  }
  return score;
}

async function queryNominatim(query, biasCenter, roadHint, { ignoreOutlier = false } = {}) {
  const params = new URLSearchParams({
    q: query,
    format: 'jsonv2',
    addressdetails: '1',
    limit: '5',
    countrycodes: 'kr',
    'accept-language': 'ko',
  });
  if (isCoord(biasCenter)) {
    params.set('viewbox', viewboxAround(biasCenter));
    params.set('bounded', '1');
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5500);
  try {
    const res = await fetch(`${NOMINATIM_URL}?${params.toString()}`, { signal: ctrl.signal });
    if (!res.ok) return null;
    const list = await res.json();
    if (!Array.isArray(list) || !list.length) return null;

    let best = null;
    let bestScore = -1;
    for (const item of list) {
      const lat = Number(item.lat);
      const lng = Number(item.lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      if (!ignoreOutlier && isCoord(biasCenter) && haversineMeters(biasCenter, { lat, lng }) > MAX_OUTLIER_METERS) {
        continue;
      }
      const s = scoreCandidate(item, roadHint);
      if (s > bestScore) {
        bestScore = s;
        best = { lat, lng, address: item.display_name, geocodeStatus: 'verified' };
      }
    }
    return best;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function cleanLandmarkFallback(raw) {
  return String(raw || '')
    .replace(/\s*(정문|후문|건너편|맞은편|인근|근처|부근|주변|일대|앞|옆|안쪽|골목)\s*/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function trustedPlaceApprox(place, biasCenter) {
  const sanitized = sanitizePlaceCoord(place?.approxLat, place?.approxLng, biasCenter, MAX_OUTLIER_METERS);
  return sanitized ? { lat: sanitized.lat, lng: sanitized.lng } : null;
}

export function buildKakaoBatchPayload(places, biasCenter, regionHint = '') {
  const items = places.map((p, idx) => {
    const primary = String(p.name || p.searchQuery || '').trim();
    const cleanedLandmark = cleanLandmarkFallback(p.landmarkHint);
    const secondary = String(
      (p.searchQuery && p.searchQuery.trim() !== primary ? p.searchQuery : '') ||
        p.roadAddressHint ||
        cleanedLandmark
    ).trim();
    const hint = String(p.roadAddressHint || regionHint || '').trim();
    const localPoint = trustedPlaceApprox(p, biasCenter) || (isCoord(biasCenter) ? biasCenter : null);
    const item = {
      id: String(idx),
      q: primary,
      ...(secondary ? { fallbackQ: secondary } : {}),
      ...(hint ? { regionHint: hint } : {}),
    };
    if (localPoint) {
      item.lat = Number(localPoint.lat);
      item.lng = Number(localPoint.lng);
    }
    return item;
  });

  const payload = { items };
  if (isCoord(biasCenter)) {
    payload.bias = { center: { lat: Number(biasCenter.lat), lng: Number(biasCenter.lng) } };
  }
  return payload;
}

export async function queryKakaoWorker(
  workerUrl,
  places,
  biasCenter,
  { regionHint = '', skipOutlierCheck = false } = {}
) {
  const resolvedUrl = resolveKakaoWorkerUrl(workerUrl);
  if (!resolvedUrl || !Array.isArray(places) || !places.length) return new Map();

  const endpoint = resolvedUrl.replace(/\/$/, '') + '/api/geocode-batch';
  const resultMap = new Map();

  for (let start = 0; start < places.length; start += BATCH_CHUNK_SIZE) {
    const slice = places.slice(start, start + BATCH_CHUNK_SIZE);
    const payload = buildKakaoBatchPayload(slice, biasCenter, regionHint);
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 7000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Trailmark-Client': KAKAO_CLIENT_ID,
        },
        body: JSON.stringify(payload),
        signal: ctrl.signal,
      });
      if (!res.ok) continue;
      const json = await res.json();
      const rows = Array.isArray(json?.results) ? json.results : [];
      for (let i = 0; i < slice.length; i++) {
        const place = slice[i];
        const row = rows.find((r) => String(r?.id) === String(i)) || rows[i];
        const hit = row?.hit || (Number.isFinite(Number(row?.lat)) ? row : null);
        const lat = Number(hit?.lat);
        const lng = Number(hit?.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;

        const checkCenter = isCoord(biasCenter)
          ? biasCenter
          : trustedPlaceApprox(place, null);
        if (!skipOutlierCheck && isCoord(checkCenter) && haversineMeters(checkCenter, { lat, lng }) > MAX_OUTLIER_METERS) {
          continue;
        }
        resultMap.set(place, {
          lat,
          lng,
          address: String(hit?.address || '').trim(),
          provider: String(hit?.provider || 'kakao'),
          geocodeStatus: 'verified',
        });
      }
    } catch {
      /* 네트워크/타임아웃 시 Nominatim 폴백으로 진행 */
    } finally {
      clearTimeout(timer);
    }
  }
  return resultMap;
}

export async function resolveAreaCenter(query, { kakaoWorkerUrl } = {}) {
  const q = String(query || '').trim();
  if (!q) return null;

  const probe = { name: q, searchQuery: q };
  const kakaoHits = await queryKakaoWorker(kakaoWorkerUrl, [probe], null, {
    regionHint: q,
    skipOutlierCheck: true,
  });
  const kHit = kakaoHits.get(probe);
  if (kHit && isCoord(kHit)) return kHit;

  return queryNominatim(q, null, '', { ignoreOutlier: true });
}

export async function geocodeCoursePlaces(course, { districtCenter, kakaoWorkerUrl, onProgress } = {}) {
  if (!course?.stops?.length) return course;
  const bias = isCoord(districtCenter) ? districtCenter : course.meta?.center;
  const regionHint = course.meta?.area || '';
  const allPlaces = [];
  for (const stop of course.stops) {
    if (stop.main) allPlaces.push(stop.main);
    for (const b of stop.backups ?? []) allPlaces.push(b);
  }

  const kakaoHits = await queryKakaoWorker(kakaoWorkerUrl, allPlaces, bias, { regionHint });
  let anyKakao = false;
  for (const p of allPlaces) {
    const kHit = kakaoHits.get(p);
    if (kHit) {
      p.lat = kHit.lat;
      p.lng = kHit.lng;
      if (kHit.address) p.verifiedAddress = kHit.address;
      p.geocodeStatus = 'verified';
      anyKakao = true;
    }
  }
  if (anyKakao) onProgress?.();

  // 카카오에서 미해결된 장소만 Nominatim 폴백 조회 (이상치 approxLat/Lng 차단 + bias 유지)
  for (const p of allPlaces) {
    if (p.geocodeStatus === 'verified' && isCoord(p)) continue;
    const safeApprox = trustedPlaceApprox(p, bias);
    const localBias = safeApprox || bias;
    const cleanLm = cleanLandmarkFallback(p.landmarkHint);
    const hit =
      (await queryNominatim(p.searchQuery || p.name, localBias, p.roadAddressHint)) ||
      (p.roadAddressHint ? await queryNominatim(p.roadAddressHint, localBias, p.roadAddressHint) : null) ||
      (cleanLm ? await queryNominatim(`${regionHint} ${cleanLm}`.trim(), localBias, p.roadAddressHint) : null);

    if (hit) {
      p.lat = hit.lat;
      p.lng = hit.lng;
      p.geocodeStatus = 'verified';
    } else if (safeApprox) {
      p.lat = safeApprox.lat;
      p.lng = safeApprox.lng;
      p.approxLat = safeApprox.lat;
      p.approxLng = safeApprox.lng;
      p.geocodeStatus = 'approx';
    } else if (isCoord(bias)) {
      p.lat = bias.lat;
      p.lng = bias.lng;
      p.approxLat = null;
      p.approxLng = null;
      p.geocodeStatus = 'approx';
    }
    onProgress?.();
  }
  return course;
}

export async function geocodePickCandidates(pool, { districtCenter, kakaoWorkerUrl, onProgress } = {}) {
  if (!pool?.candidates?.length) return pool;
  const bias = isCoord(districtCenter) ? districtCenter : pool.meta?.center;
  const regionHint = pool.meta?.area || '';
  const allPlaces = pool.candidates;

  const kakaoHits = await queryKakaoWorker(kakaoWorkerUrl, allPlaces, bias, { regionHint });
  let anyKakao = false;
  for (const p of allPlaces) {
    const kHit = kakaoHits.get(p);
    if (kHit) {
      p.lat = kHit.lat;
      p.lng = kHit.lng;
      if (kHit.address) p.verifiedAddress = kHit.address;
      p.geocodeStatus = 'verified';
      anyKakao = true;
    }
  }
  if (anyKakao) onProgress?.();

  for (const p of allPlaces) {
    if (p.geocodeStatus === 'verified' && isCoord(p)) continue;
    const safeApprox = trustedPlaceApprox(p, bias);
    const localBias = safeApprox || bias;
    const hit = await queryNominatim(p.searchQuery || p.name, localBias, p.landmarkHint || '');
    if (hit) {
      p.lat = hit.lat;
      p.lng = hit.lng;
      p.geocodeStatus = 'verified';
    } else if (safeApprox) {
      p.lat = safeApprox.lat;
      p.lng = safeApprox.lng;
      p.approxLat = safeApprox.lat;
      p.approxLng = safeApprox.lng;
      p.geocodeStatus = 'approx';
    } else if (isCoord(bias)) {
      p.lat = bias.lat;
      p.lng = bias.lng;
      p.approxLat = null;
      p.approxLng = null;
      p.geocodeStatus = 'approx';
    }
    onProgress?.();
  }
  return pool;
}
