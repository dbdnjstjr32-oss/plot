// 1단계: Haversine × 1.32 도보 추정 (즉시 반응), 2단계: OSRM 실제 골목 경로 비동기 보정.

const R = 6371000;
const DETOUR_FACTOR = 1.32;
const WALK_SPEED_NORMAL = 67; // m/min (~4.0 km/h)
const WALK_SPEED_HEELS = 55;  // m/min (#구두신음)
const ROUTE_CACHE_KEY = 'plot.routecache.v1';
const OSRM_FOOT_BASE = 'https://router.project-osrm.org/route/v1/foot/';

const memRoutes = new Map();
let diskRoutes = null;

export function isCoord(p) {
  return !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng);
}

export function isKoreaCoord(p) {
  return isCoord(p) && p.lat >= 33.0 && p.lat <= 38.9 && p.lng >= 124.5 && p.lng <= 132.0;
}

/**
 * AI가 생성한 근사 좌표의 오타(경도 앞자리 '1' 누락: 27.4 -> 127.4, 위경도 뒤바뀜, 0/0,
 * 기준 동네에서 12km 이상 벗어난 해외/타지역 이상치)를 차단·정규화한다.
 */
export function sanitizePlaceCoord(rawLat, rawLng, anchorCenter = null, maxMeters = 12000) {
  let lat = Number(rawLat);
  let lng = Number(rawLng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) < 0.001 && Math.abs(lng) < 0.001) return null;

  // 위도/경도 뒤바뀜 자동 복구 (예: lat=127.4, lng=36.3)
  if (lat >= 124.5 && lat <= 132.0 && lng >= 33.0 && lng <= 38.9) {
    [lat, lng] = [lng, lat];
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  const anchor = isCoord(anchorCenter) ? anchorCenter : null;
  // 한국 권역 기준: 경도 앞자리 '1' 누락(예: 27.42 -> 127.42) 자동 보정 검사
  if ((!anchor || isKoreaCoord(anchor)) && lat >= 33.0 && lat <= 38.9 && lng >= 24.5 && lng <= 32.0) {
    const fixedLng = lng + 100;
    if (!anchor || haversineMeters(anchor, { lat, lng: fixedLng }) <= maxMeters) {
      return { lat, lng: fixedLng, recovered: true };
    }
  }

  if (anchor) {
    if (haversineMeters(anchor, { lat, lng }) > maxMeters) return null;
  } else if (!isKoreaCoord({ lat, lng })) {
    return null;
  }
  return { lat, lng, recovered: false };
}

export function medianKoreaCenter(rawItems) {
  const lats = [];
  const lngs = [];
  for (const item of rawItems || []) {
    if (!item || typeof item !== 'object') continue;
    let lat = Number(item.lat ?? item.approxLat);
    let lng = Number(item.lng ?? item.approxLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    if (lat >= 124.5 && lat <= 132.0 && lng >= 33.0 && lng <= 38.9) [lat, lng] = [lng, lat];
    if (isKoreaCoord({ lat, lng })) {
      lats.push(lat);
      lngs.push(lng);
    }
  }
  if (!lats.length) return null;
  lats.sort((a, b) => a - b);
  lngs.sort((a, b) => a - b);
  const mid = Math.floor(lats.length / 2);
  return { lat: lats[mid], lng: lngs[mid] };
}

export function haversineMeters(a, b) {
  if (!isCoord(a) || !isCoord(b)) return 0;
  const toRad = (d) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

export function estimateWalkFromStraight(a, b, heelsMode = false) {
  const straight = haversineMeters(a, b);
  const meters = Math.round(straight * DETOUR_FACTOR);
  const speed = heelsMode ? WALK_SPEED_HEELS : WALK_SPEED_NORMAL;
  const minutes = meters > 0 ? Math.max(1, Math.round(meters / speed)) : 0;
  return {
    meters,
    minutes,
    coords: isCoord(a) && isCoord(b) ? [[a.lng, a.lat], [b.lng, b.lat]] : [],
    source: 'estimated',
  };
}

function loadDiskRoutes() {
  if (diskRoutes) return diskRoutes;
  diskRoutes = {};
  try {
    if (typeof localStorage !== 'undefined') {
      diskRoutes = JSON.parse(localStorage.getItem(ROUTE_CACHE_KEY) || '{}') || {};
    }
  } catch {
    diskRoutes = {};
  }
  return diskRoutes;
}

function saveDiskRoute(key, value) {
  try {
    if (typeof localStorage === 'undefined') return;
    const all = loadDiskRoutes();
    all[key] = value;
    const keys = Object.keys(all);
    for (const k of keys.slice(0, Math.max(0, keys.length - 80))) delete all[k];
    localStorage.setItem(ROUTE_CACHE_KEY, JSON.stringify(all));
  } catch {
    /* quota ignore */
  }
}

function legKey(a, b) {
  return `${a.lat.toFixed(5)},${a.lng.toFixed(5)}|${b.lat.toFixed(5)},${b.lng.toFixed(5)}`;
}

async function queryOsrm(base, a, b) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 5000);
  try {
    const url = `${base}${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson`;
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const json = await res.json();
    if (json.code !== 'Ok' || !json.routes?.length) throw new Error(json.code || 'no_route');
    const r = json.routes[0];
    return {
      meters: Math.round(r.distance),
      coords: r.geometry.coordinates, // [lng, lat]
      source: 'osrm',
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function resolveLegRoute(a, b, heelsMode = false) {
  if (!isCoord(a) || !isCoord(b)) return null;
  const key = legKey(a, b);
  const speed = heelsMode ? WALK_SPEED_HEELS : WALK_SPEED_NORMAL;

  if (memRoutes.has(key)) {
    const cached = memRoutes.get(key);
    return { ...cached, minutes: Math.max(1, Math.round(cached.meters / speed)) };
  }

  const disk = loadDiskRoutes()[key];
  if (disk && Array.isArray(disk.coords)) {
    memRoutes.set(key, disk);
    return { ...disk, minutes: Math.max(1, Math.round(disk.meters / speed)) };
  }

  try {
    const data = await queryOsrm(OSRM_FOOT_BASE, a, b);
    const straight = haversineMeters(a, b);
    if (straight > 0 && data.meters > straight * 2.2) {
      return estimateWalkFromStraight(a, b, heelsMode);
    }
    memRoutes.set(key, data);
    saveDiskRoute(key, data);
    return { ...data, minutes: Math.max(1, Math.round(data.meters / speed)) };
  } catch {
    return estimateWalkFromStraight(a, b, heelsMode);
  }
}

export function computeImmediateCourseState(course) {
  if (!course || !Array.isArray(course.stops)) {
    return { legs: [], totalWalkMeters: 0, totalWalkMinutes: 0, totalBudgetPerPerson: 0 };
  }
  const heelsMode = Boolean(course.meta?.heelsMode);
  const stops = course.stops;
  const legs = [];
  let totalWalkMeters = 0;
  let totalWalkMinutes = 0;
  let totalBudgetPerPerson = 0;

  for (let i = 0; i < stops.length; i++) {
    totalBudgetPerPerson += Number(stops[i]?.main?.costPerPerson) || 0;
    if (i > 0) {
      const prev = stops[i - 1].main;
      const curr = stops[i].main;
      const est = estimateWalkFromStraight(prev, curr, heelsMode);
      legs.push({ fromIndex: i - 1, toIndex: i, ...est });
      totalWalkMeters += est.meters;
      totalWalkMinutes += est.minutes;
    }
  }

  return { legs, totalWalkMeters, totalWalkMinutes, totalBudgetPerPerson };
}
