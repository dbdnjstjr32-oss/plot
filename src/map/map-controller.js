// MapLibre GL 지도 컨트롤러. preserveDrawingBuffer + 16:10 코스 핀 합성 스냅샷 지원.

import { isCoord, haversineMeters, medianKoreaCenter } from '../geo/routing.js';

const STYLE_URL = {
  light: 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json',
  dark: 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json',
};

const KO_FIRST = ['coalesce', ['get', 'name:ko'], ['get', 'name:en']];

function koreanFirst(expr) {
  if (!Array.isArray(expr)) return expr;
  if (expr.length === 2 && expr[0] === 'get' && expr[1] === 'name:en') return KO_FIRST;
  return expr.map(koreanFirst);
}

function createCirclePolygon(center, radiusMeters = 600, steps = 48) {
  const latRad = (center.lat * Math.PI) / 180;
  const dLat = radiusMeters / 111320;
  const dLng = radiusMeters / (111320 * Math.cos(latRad));
  const ring = [];
  for (let i = 0; i <= steps; i++) {
    const theta = (i / steps) * 2 * Math.PI;
    ring.push([center.lng + dLng * Math.cos(theta), center.lat + dLat * Math.sin(theta)]);
  }
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [ring] }, properties: {} }],
  };
}

export function createMapController({ containerEl, fallbackBannerEl, onSelectStop }) {
  let map = null;
  let maplibregl = null;
  let ready = false;
  let currentTheme = 'light';
  let markers = [];
  let pendingRender = null;
  let pendingFitCourse = null;
  let bottomPadding = 220;

  function showFallback(show) {
    if (fallbackBannerEl) fallbackBannerEl.hidden = !show;
  }

  function applyKoreanLabels() {
    if (!map) return;
    try {
      const style = map.getStyle();
      if (!style?.layers) return;
      for (const layer of style.layers) {
        if (layer.type === 'symbol' && layer.layout?.['text-field']) {
          map.setLayoutProperty(layer.id, 'text-field', koreanFirst(layer.layout['text-field']));
        }
      }
    } catch {
      /* ignore label patch errors */
    }
  }

  function ensureVectorSources() {
    if (!map || !ready) return;
    if (!map.getSource('plot-radius')) {
      map.addSource('plot-radius', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'plot-radius-fill',
        type: 'fill',
        source: 'plot-radius',
        paint: { 'fill-color': currentTheme === 'dark' ? '#FF6B4A' : '#D94E34', 'fill-opacity': 0.06 },
      });
      map.addLayer({
        id: 'plot-radius-line',
        type: 'line',
        source: 'plot-radius',
        paint: {
          'line-color': currentTheme === 'dark' ? '#FF6B4A' : '#D94E34',
          'line-width': 1.5,
          'line-dasharray': [3, 3],
          'line-opacity': 0.65,
        },
      });
    }

    if (!map.getSource('plot-main-route')) {
      map.addSource('plot-main-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'plot-main-route-line',
        type: 'line',
        source: 'plot-main-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': currentTheme === 'dark' ? '#F4F4F5' : '#18181B',
          'line-width': 3.5,
          'line-opacity': 0.88,
        },
      });
    }

    if (!map.getSource('plot-backup-route')) {
      map.addSource('plot-backup-route', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
      map.addLayer({
        id: 'plot-backup-route-line',
        type: 'line',
        source: 'plot-backup-route',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': currentTheme === 'dark' ? '#A1A1AA' : '#52525B',
          'line-width': 2.2,
          'line-dasharray': [2, 3],
          'line-opacity': 0.85,
        },
      });
    }
  }

  function clearMarkers() {
    for (const m of markers) m.remove();
    markers = [];
  }

  function makePinNode({ text, label, showLabel = true, isAnchor, isActive, isBackup, onClick }) {
    const wrap = document.createElement('div');
    wrap.className = 'plot-pin' +
      (isAnchor ? ' is-anchor' : '') +
      (isActive ? ' is-active' : '') +
      (isBackup ? ' is-backup' : '');
    const dot = document.createElement('div');
    dot.className = 'plot-pin-dot';
    dot.textContent = text;
    wrap.append(dot);
    if (showLabel && label) {
      const lbl = document.createElement('div');
      lbl.className = 'plot-pin-label';
      lbl.textContent = label;
      wrap.append(lbl);
    }
    wrap.addEventListener('click', (e) => {
      e.stopPropagation();
      onClick?.();
    });
    return wrap;
  }

  function resolveLabelVisibility(stops, activeStopId) {
    const visible = new Set();
    if (!map) return visible;
    const boxes = [];
    const ordered = [...stops].sort((a, b) => (a.id === activeStopId ? -1 : b.id === activeStopId ? 1 : 0));

    for (const stop of ordered) {
      if (!isCoord(stop.main)) continue;
      const pt = map.project([stop.main.lng, stop.main.lat]);
      const box = { x1: pt.x - 52, y1: pt.y - 2, x2: pt.x + 52, y2: pt.y + 24 };
      const overlaps = boxes.some((b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2));
      if (!overlaps || stop.id === activeStopId) {
        visible.add(stop.id);
        boxes.push(box);
      }
    }
    return visible;
  }

  function renderData(payload) {
    pendingRender = payload;
    if (!map || !ready) return;
    ensureVectorSources();
    clearMarkers();

    const { mode, wizardCenter, wizardRadiusMeters, course, legs, activeStopId, expandedBackupStopId, pick } = payload;

    // 1) Wizard 모드: 동적 반경 서클 + 중심점 마커
    if (mode === 'wizard') {
      const circleData = isCoord(wizardCenter)
        ? createCirclePolygon(wizardCenter, wizardRadiusMeters || 600)
        : { type: 'FeatureCollection', features: [] };
      map.getSource('plot-radius')?.setData(circleData);
      map.getSource('plot-main-route')?.setData({ type: 'FeatureCollection', features: [] });
      map.getSource('plot-backup-route')?.setData({ type: 'FeatureCollection', features: [] });
      if (isCoord(wizardCenter)) {
        const centerNode = makePinNode({ text: '●', label: '', showLabel: false, isActive: true });
        markers.push(new maplibregl.Marker({ element: centerNode, anchor: 'center' }).setLngLat([wizardCenter.lng, wizardCenter.lat]).addTo(map));
      }
      return;
    }

    // 2) Pick (식당/카페 아키네이터) 모드: 동적 반경 서클 + 남은 후보 핀(최후 1곳은 ★)
    if (mode === 'pick' && pick) {
      const center = pick.center;
      const circleData = isCoord(center)
        ? createCirclePolygon(center, pick.radiusMeters || 800)
        : { type: 'FeatureCollection', features: [] };
      map.getSource('plot-radius')?.setData(circleData);
      map.getSource('plot-main-route')?.setData({ type: 'FeatureCollection', features: [] });
      map.getSource('plot-backup-route')?.setData({ type: 'FeatureCollection', features: [] });

      if (pick.stage === 'akinator' && Array.isArray(pick.remaining) && pick.remaining.length) {
        const isWinner = pick.remaining.length === 1;
        const showAllLabels = pick.remaining.length <= 4;
        pick.remaining.forEach((cand, idx) => {
          if (!isCoord(cand)) return;
          const node = makePinNode({
            text: isWinner ? '★' : String(idx + 1),
            label: cand.name,
            showLabel: isWinner || showAllLabels,
            isAnchor: isWinner,
            isActive: isWinner,
          });
          const m = new maplibregl.Marker({ element: node, anchor: 'bottom' })
            .setLngLat([cand.lng, cand.lat])
            .addTo(map);
          m.getElement().style.zIndex = isWinner ? '30' : '12';
          markers.push(m);
        });
      } else if (isCoord(center)) {
        const centerNode = makePinNode({ text: pick.kind === 'cafe' ? '☕' : '🍽', label: '', showLabel: false, isActive: true });
        markers.push(new maplibregl.Marker({ element: centerNode, anchor: 'center' }).setLngLat([center.lng, center.lat]).addTo(map));
      }
      return;
    }

    map.getSource('plot-radius')?.setData({ type: 'FeatureCollection', features: [] });
    if (!course?.stops?.length) return;

    // 2) 메인 동선 실선
    const legFeatures = [];
    for (const leg of legs ?? []) {
      if (Array.isArray(leg?.coords) && leg.coords.length >= 2) {
        legFeatures.push({
          type: 'Feature',
          geometry: { type: 'LineString', coordinates: leg.coords },
          properties: {},
        });
      }
    }
    map.getSource('plot-main-route')?.setData({ type: 'FeatureCollection', features: legFeatures });

    // 3) 플랜 B 서랍이 열렸을 때만 B1/B2 점선 및 핀 노출
    const backupFeatures = [];
    if (expandedBackupStopId) {
      const focusStop = course.stops.find((s) => s.id === expandedBackupStopId);
      if (focusStop && isCoord(focusStop.main)) {
        (focusStop.backups ?? []).forEach((b, bIdx) => {
          if (!isCoord(b)) return;
          backupFeatures.push({
            type: 'Feature',
            geometry: {
              type: 'LineString',
              coordinates: [[focusStop.main.lng, focusStop.main.lat], [b.lng, b.lat]],
            },
            properties: {},
          });
          const node = makePinNode({
            text: `B${bIdx + 1}`,
            label: b.name,
            isBackup: true,
            onClick: () => onSelectStop?.(focusStop.id),
          });
          const m = new maplibregl.Marker({ element: node, anchor: 'bottom' }).setLngLat([b.lng, b.lat]).addTo(map);
          m.getElement().style.zIndex = '15';
          markers.push(m);
        });
      }
    }
    map.getSource('plot-backup-route')?.setData({ type: 'FeatureCollection', features: backupFeatures });

    // 4) 메인 핀 (1, 2, 3, 4) — 활성 핀 z-index 최상위 + 충돌 라벨 숨김
    const labelSet = resolveLabelVisibility(course.stops, activeStopId);
    course.stops.forEach((stop, i) => {
      if (!isCoord(stop.main)) return;
      const isAct = stop.id === activeStopId;
      const node = makePinNode({
        text: String(i + 1),
        label: stop.main.name,
        showLabel: labelSet.has(stop.id),
        isAnchor: stop.isAnchor,
        isActive: isAct,
        onClick: () => onSelectStop?.(stop.id),
      });
      const m = new maplibregl.Marker({ element: node, anchor: 'bottom' })
        .setLngLat([stop.main.lng, stop.main.lat])
        .addTo(map);
      m.getElement().style.zIndex = isAct ? '30' : '10';
      markers.push(m);
    });
  }

  async function init({ center, theme = 'light' }) {
    currentTheme = theme;
    try {
      const mod = await import('../../vendor/maplibre-gl.mjs');
      maplibregl = mod.default ?? mod;
      map = new maplibregl.Map({
        container: containerEl,
        style: STYLE_URL[currentTheme] ?? STYLE_URL.light,
        center: [center.lng, center.lat],
        zoom: 14.8,
        pitch: 24,
        attributionControl: false,
        preserveDrawingBuffer: true,
        canvasContextAttributes: { preserveDrawingBuffer: true },
      });

      map.on('load', () => {
        ready = true;
        showFallback(false);
        applyKoreanLabels();
        if (pendingRender) renderData(pendingRender);
        if (pendingFitCourse) {
          const c = pendingFitCourse;
          pendingFitCourse = null;
          fitCourse(c);
        }
      });

      map.on('style.load', () => {
        ready = true;
        applyKoreanLabels();
        if (pendingRender) renderData(pendingRender);
        if (pendingFitCourse) {
          const c = pendingFitCourse;
          pendingFitCourse = null;
          fitCourse(c, { immediate: true });
        }
      });

      map.on('moveend', () => {
        if (pendingRender?.mode === 'course') renderData(pendingRender);
      });

      map.on('error', () => {
        if (!ready) showFallback(true);
      });
    } catch {
      showFallback(true);
    }
  }

  function setTheme(theme) {
    if (theme === currentTheme) return;
    currentTheme = theme;
    if (!map) return;
    ready = false;
    map.setStyle(STYLE_URL[currentTheme] ?? STYLE_URL.light);
  }

  function setBottomPadding(px) {
    bottomPadding = Number(px) || 0;
  }

  function flyTo(center, zoom = 14.1, pitch = 28) {
    if (!map || !isCoord(center)) return;
    const isDesktop = window.innerWidth >= 1024;
    const h = containerEl?.clientHeight || window.innerHeight || 800;
    const safeBottom = Math.min(Math.round(h * 0.52), bottomPadding);
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    map.flyTo({
      center: [center.lng, center.lat],
      zoom,
      pitch,
      padding: isDesktop ? { top: 40, bottom: 40, left: 20, right: 20 } : { top: 68, bottom: safeBottom, left: 20, right: 20 },
      duration: 800,
    });
  }

  function fitCourse(course, { immediate = false } = {}) {
    if (!course?.stops?.length) return;
    if (!map) {
      pendingFitCourse = course;
      return;
    }
    if (!ready) {
      pendingFitCourse = course;
    }
    const rawPoints = course.stops.map((s) => s.main).filter(isCoord);
    const anchor = isCoord(course.meta?.center) ? course.meta.center : medianKoreaCenter(rawPoints);
    const safePoints = anchor
      ? rawPoints.filter((p) => haversineMeters(anchor, p) <= 25000)
      : rawPoints;
    const coords = (safePoints.length ? safePoints : rawPoints).map((p) => [p.lng, p.lat]);
    if (!coords.length) return;
    map.stop();
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    if (coords.length === 1) return flyTo({ lng: coords[0][0], lat: coords[0][1] }, 15.2, 20);

    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    for (const [lng, lat] of coords) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const isDesktop = window.innerWidth >= 1024;
    const h = containerEl?.clientHeight || window.innerHeight || 800;
    const safeBottom = Math.min(Math.round(h * 0.52), bottomPadding + 24);
    map.fitBounds(
      [[minLng, minLat], [maxLng, maxLat]],
      {
        padding: isDesktop
          ? { top: 70, bottom: 60, left: 60, right: 60 }
          : { top: 82, bottom: safeBottom, left: 52, right: 52 },
        maxZoom: 15.8,
        duration: immediate ? 0 : 600,
      }
    );
  }

  /** 코스 바운딩 박스 중심으로 16:10 비율 크롭 + 번호 핀/라벨 직접 합성 */
  async function captureCourseSnapshot(course) {
    if (!map || !ready || !course?.stops?.length) return null;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; resolve(); } };
      map.once('render', finish);
      map.triggerRepaint();
      setTimeout(finish, 180);
    });

    const glCanvas = map.getCanvas();
    const dpr = glCanvas.width / (glCanvas.clientWidth || glCanvas.width);
    const cssW = glCanvas.clientWidth || glCanvas.width;
    const cssH = glCanvas.clientHeight || glCanvas.height;

    const pts = course.stops
      .map((s, idx) => ({ stop: s, idx, pt: isCoord(s.main) ? map.project([s.main.lng, s.main.lat]) : null }))
      .filter((x) => x.pt);

    if (!pts.length) return null;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const { pt } of pts) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const spanX = Math.max(180, (maxX - minX) + 120);
    const spanY = Math.max(120, (maxY - minY) + 96);

    let cropW = Math.min(cssW, Math.max(spanX, spanY * 1.6));
    let cropH = cropW / 1.6;
    if (cropH > cssH) {
      cropH = cssH;
      cropW = Math.min(cssW, cropH * 1.6);
    }

    const sxCss = Math.max(0, Math.min(cssW - cropW, cx - cropW / 2));
    const syCss = Math.max(0, Math.min(cssH - cropH, cy - cropH / 2));

    const outW = 960;
    const outH = 600;
    const out = document.createElement('canvas');
    out.width = outW;
    out.height = outH;
    const ctx = out.getContext('2d');
    const dark = currentTheme === 'dark';

    ctx.drawImage(
      glCanvas,
      sxCss * dpr,
      syCss * dpr,
      cropW * dpr,
      cropH * dpr,
      0,
      0,
      outW,
      outH
    );

    const scale = outW / cropW;
    pts.forEach(({ stop, idx, pt }) => {
      const px = (pt.x - sxCss) * scale;
      const py = (pt.y - syCss) * scale;

      ctx.fillStyle = stop.isAnchor ? (dark ? '#E2B767' : '#C68B2C') : (dark ? '#FF6B4A' : '#D94E34');
      ctx.beginPath();
      ctx.arc(px, py - 14, 18, 0, Math.PI * 2);
      ctx.fill();

      ctx.lineWidth = 3;
      ctx.strokeStyle = dark ? '#18181B' : '#FFFFFF';
      ctx.stroke();

      ctx.fillStyle = stop.isAnchor ? '#18181B' : '#FFFFFF';
      ctx.font = '800 18px Pretendard, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(idx + 1), px, py - 13);

      // 짧은 장소명 배지
      const name = String(stop.main.name || '').slice(0, 11);
      ctx.font = '700 14px Pretendard, sans-serif';
      const tw = ctx.measureText(name).width + 16;
      const bx = px - tw / 2;
      const by = py + 10;
      ctx.fillStyle = dark ? 'rgba(24,24,27,0.92)' : 'rgba(255,255,255,0.94)';
      ctx.beginPath();
      ctx.roundRect(bx, by, tw, 24, 12);
      ctx.fill();
      ctx.strokeStyle = dark ? '#3F3F46' : '#E4E2DC';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.fillStyle = dark ? '#F4F4F5' : '#18181B';
      ctx.fillText(name, px, by + 13);
    });

    return out.toDataURL('image/png');
  }

  function fitPoints(points, { immediate = false } = {}) {
    const rawPoints = (points || []).filter(isCoord);
    const anchor = medianKoreaCenter(rawPoints);
    const safePoints = anchor
      ? rawPoints.filter((p) => haversineMeters(anchor, p) <= 25000)
      : rawPoints;
    const coords = (safePoints.length ? safePoints : rawPoints).map((p) => [p.lng, p.lat]);
    if (!map || !coords.length) return;
    map.stop();
    map.setPadding({ top: 0, bottom: 0, left: 0, right: 0 });
    if (coords.length === 1) return flyTo({ lng: coords[0][0], lat: coords[0][1] }, 15.8, 26);

    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    for (const [lng, lat] of coords) {
      if (lng < minLng) minLng = lng;
      if (lng > maxLng) maxLng = lng;
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
    }
    const isDesktop = window.innerWidth >= 1024;
    const h = containerEl?.clientHeight || window.innerHeight || 800;
    const safeBottom = Math.min(Math.round(h * 0.56), bottomPadding + 20);
    map.fitBounds(
      [[minLng, minLat], [maxLng, maxLat]],
      {
        padding: isDesktop
          ? { top: 70, bottom: 60, left: 60, right: 60 }
          : { top: 82, bottom: safeBottom, left: 48, right: 48 },
        maxZoom: 15.8,
        duration: immediate ? 0 : 600,
      }
    );
  }

  function updateRadiusCircle(center, radiusMeters) {
    if (!map || !ready || !isCoord(center)) return;
    map.getSource('plot-radius')?.setData(createCirclePolygon(center, Number(radiusMeters) || 600));
  }

  return {
    init,
    setTheme,
    setBottomPadding,
    render: renderData,
    updateRadiusCircle,
    flyTo,
    fitCourse,
    fitPoints,
    captureCourseSnapshot,
  };
}
