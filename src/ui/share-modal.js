// 4:5 에디토리얼 공유 포스터 모달 + 16:10 핀 합성 PNG + Capacitor/Toss 네이티브 저장/공유 + 네이버지도 링크 복사.

import { openModalWithMotion, closeModalWithMotion } from './transitions.js';
import { copyTextSafe, isTossMiniApp, saveBase64ImageInToss } from '../platform/toss-bridge.js';

function formatWon(n) {
  const num = Number(n) || 0;
  if (num === 0) return '무료';
  return `${num.toLocaleString('ko-KR')}원`;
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

async function renderPosterPng({ course, metrics, mapDataUrl, theme }) {
  const W = 1080;
  const H = 1350;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  const dark = theme === 'dark';
  ctx.fillStyle = dark ? '#0E0E10' : '#F7F6F2';
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = dark ? '#FF6B4A' : '#D94E34';
  ctx.font = '800 28px Pretendard, sans-serif';
  ctx.fillText('PLOT · TODAY COURSE', 64, 82);

  ctx.fillStyle = dark ? '#F4F4F5' : '#18181B';
  ctx.font = '800 46px Pretendard, sans-serif';
  ctx.fillText(course.meta?.title || '오늘의 코스', 64, 144, W - 128);

  ctx.fillStyle = dark ? '#A1A1AA' : '#52525B';
  ctx.font = '600 26px Pretendard, sans-serif';
  const tw = course.meta?.timeWindow;
  ctx.fillText(`${course.meta?.area || ''} · ${tw?.start || ''} ~ ${tw?.end || ''} · ${course.meta?.relationship || ''}`, 64, 190);

  // 16:10 Map snapshot box (952 x 595 — exact 16:10, zero squish!)
  const mapX = 64;
  const mapY = 224;
  const mapW = W - 128; // 952
  const mapH = Math.round(mapW / 1.6); // 595
  ctx.fillStyle = dark ? '#18181B' : '#EFECE6';
  ctx.fillRect(mapX, mapY, mapW, mapH);
  if (mapDataUrl) {
    await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        ctx.drawImage(img, mapX, mapY, mapW, mapH);
        resolve();
      };
      img.onerror = resolve;
      img.src = mapDataUrl;
    });
  }

  const maxVisible = Math.min(course.stops.length, 6);
  const rowPitch = maxVisible > 4 ? 68 : 84;
  let y = mapY + mapH + 56;
  course.stops.slice(0, maxVisible).forEach((s, i) => {
    ctx.fillStyle = s.isAnchor ? (dark ? '#E2B767' : '#C68B2C') : (dark ? '#FF6B4A' : '#D94E34');
    ctx.beginPath();
    ctx.arc(84, y - 6, 18, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = s.isAnchor ? '#18181B' : '#FFFFFF';
    ctx.font = '800 21px Pretendard, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(i + 1), 84, y - 5);

    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = dark ? '#F4F4F5' : '#18181B';
    ctx.font = '700 28px Pretendard, sans-serif';
    ctx.fillText(`${s.timeStart}  ${s.main.name}`, 122, y, W - 340);

    ctx.fillStyle = dark ? '#A1A1AA' : '#52525B';
    ctx.font = '600 25px Pretendard, sans-serif';
    const costLabel = formatWon(s.main.costPerPerson);
    const w = ctx.measureText(costLabel).width;
    ctx.fillText(costLabel, W - 64 - w, y);

    ctx.strokeStyle = dark ? '#2E2E35' : '#E4E2DC';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(64, y + 20);
    ctx.lineTo(W - 64, y + 20);
    ctx.stroke();
    y += rowPitch;
  });

  ctx.textAlign = 'left';
  ctx.fillStyle = dark ? '#F4F4F5' : '#18181B';
  ctx.font = '800 30px Pretendard, sans-serif';
  ctx.fillText(
    `1인 예상 ${formatWon(metrics.totalBudgetPerPerson)} · 총 도보 ${metrics.totalWalkMinutes}분`,
    64,
    H - 54
  );

  return canvas.toDataURL('image/png');
}

export function buildKakaoShareText(course, metrics) {
  const tw = course.meta?.timeWindow;
  const header = `[PLOT] ${course.meta?.title || '오늘 코스 어때?'}\n📍 ${course.meta?.area || ''} · ${tw?.start || ''}~${tw?.end || ''}\n`;
  const lines = course.stops.map((s, idx) => {
    const q = encodeURIComponent(s.main.searchQuery || s.main.name);
    return `${idx + 1}. ${s.timeStart} ${s.main.name} (${formatWon(s.main.costPerPerson)})\n   지도: https://map.naver.com/p/search/${q}`;
  });
  const footer = `\n🚶 총 도보 약 ${metrics.totalWalkMinutes}분 · 💰 1인 예상 ${formatWon(metrics.totalBudgetPerPerson)}`;
  return `${header}\n${lines.join('\n')}${footer}`;
}

async function saveOrShareNativeImage(dataUrl, title) {
  const fileName = `plot-course-${Date.now()}.png`;
  if (isTossMiniApp()) {
    const saved = await saveBase64ImageInToss(dataUrl, fileName);
    if (saved) return 'saved';
  }
  const cap = window.Capacitor;
  const fs = cap?.Plugins?.Filesystem;
  const share = cap?.Plugins?.Share;
  if (!cap?.isNativePlatform?.() || !fs || !share) return false;

  const base64 = dataUrl.split(',')[1];
  const written = await fs.writeFile({
    path: fileName,
    data: base64,
    directory: 'CACHE',
  });
  await share.share({
    title: title || 'PLOT 코스 카드',
    text: title || '오늘 이 코스 어때?',
    url: written.uri,
    dialogTitle: '코스 포스터 공유 또는 저장',
  });
  return 'shared';
}

export async function openShareModal({ modalRoot, store, mapController, onToast }) {
  const state = store.getState();
  const { course, metrics, theme } = state;
  if (!course) return;

  const mapDataUrl = await mapController.captureCourseSnapshot?.(course);
  const close = () => closeModalWithMotion(modalRoot);

  modalRoot.onclick = (e) => {
    if (e.target === modalRoot) close();
  };

  const tw = course.meta?.timeWindow;
  const card = el(
    'div',
    { class: 'modal-card' },
    el(
      'div',
      { class: 'wiz-top' },
      el('strong', { text: '상대방 컨펌용 코스 카드' }),
      el('button', { class: 'wiz-close-btn', type: 'button', text: '✕', onClick: close })
    ),
    el(
      'div',
      { class: 'poster-card' },
      el('div', { class: 'wiz-kicker', text: 'PLOT · TODAY COURSE' }),
      el('h2', { class: 'wiz-title', style: 'margin-bottom:4px;', text: `${course.meta?.title}` }),
      el('div', {
        class: 'stop-cost-hint',
        text: `${course.meta?.area || ''} · ${tw?.start || ''} ~ ${tw?.end || ''}${course.meta?.relationship ? ` · ${course.meta.relationship}` : ''}`,
      }),
      mapDataUrl
        ? el('img', { class: 'poster-map-img', src: mapDataUrl, alt: '코스 지도 스냅샷' })
        : el('div', { class: 'poster-map-img', style: 'display:flex;align-items:center;justify-content:center;font-size:12px;color:var(--text-muted);', text: '지도 스냅샷 준비 안 됨 (오프라인/WebGL 제한)' }),
      el(
        'div',
        { class: 'poster-stop-list' },
        ...course.stops.map((s, i) =>
          el(
            'div',
            { class: 'poster-stop-row' },
            el('span', { text: `${i + 1}. ${s.timeStart} ${s.main.name}` }),
            el('strong', { text: formatWon(s.main.costPerPerson) })
          )
        )
      ),
      el('div', {
        style: 'font-size:13px;font-weight:800;margin-top:8px;',
        text: `1인 예상 ${formatWon(metrics.totalBudgetPerPerson)} · 총 도보 ${metrics.totalWalkMinutes}분`,
      })
    ),
    el(
      'div',
      { class: 'wiz-footer' },
      el('button', {
        class: 'btn-secondary',
        type: 'button',
        text: window.Capacitor?.isNativePlatform?.() ? '이미지 공유·저장' : '이미지로 저장',
        onClick: async () => {
          try {
            const url = await renderPosterPng({ course, metrics, mapDataUrl, theme });
            const handledNative = await saveOrShareNativeImage(url, course.meta?.title);
            if (handledNative === 'saved') {
              onToast('4:5 코스 포스터 이미지를 기기에 저장했어요!');
              return;
            }
            if (handledNative) {
              onToast('코스 포스터 공유 시트를 열었어요!');
              return;
            }
            const a = document.createElement('a');
            a.href = url;
            a.download = `plot-${Date.now()}.png`;
            a.click();
            onToast('4:5 코스 포스터 이미지를 저장했어요!');
          } catch (err) {
            onToast(`이미지 저장 실패: ${err.message}`);
          }
        },
      }),
      el('button', {
        class: 'btn-primary',
        type: 'button',
        text: '텍스트+지도링크 복사',
        onClick: async () => {
          const ok = await copyTextSafe(buildKakaoShareText(course, metrics));
          onToast(ok ? '카톡 공유용 코스와 네이버지도 링크를 복사했어요!' : '클립보드 복사에 실패했어요.');
        },
      })
    )
  );

  openModalWithMotion(modalRoot, card);
}
