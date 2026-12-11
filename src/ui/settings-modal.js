// 설정 모달: BYOK API 키(Gemini/OpenAI, localStorage 전용) 및 카카오 지오코드 워커 URL.

import { DEFAULT_KAKAO_WORKER_URL } from '../geo/geocoder.js';
import { openModalWithMotion, closeModalWithMotion } from './transitions.js';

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

export function openSettingsModal({ modalRoot, store, onToast }) {
  const s = store.getState().settings;
  let provider = s.byokProvider;
  let apiKey = s.byokKey;
  let workerUrl = s.kakaoWorkerUrl;

  const close = () => closeModalWithMotion(modalRoot);

  modalRoot.onclick = (e) => {
    if (e.target === modalRoot) close();
  };

  const providerSelect = el(
    'select',
    { class: 'time-select', style: 'width:100%;margin-bottom:10px;', onChange: (e) => { provider = e.target.value; } },
    el('option', { value: 'gemini', selected: provider === 'gemini' ? 'selected' : false, text: 'Google Gemini (gemini-2.5-flash)' }),
    el('option', { value: 'openai', selected: provider === 'openai' ? 'selected' : false, text: 'OpenAI (gpt-4o-mini)' })
  );

  const keyInput = el('input', {
    class: 'wiz-input',
    style: 'width:100%;margin-bottom:12px;',
    type: 'password',
    placeholder: '내 API 키 입력 (기기 localStorage에만 저장)',
    value: apiKey,
    onInput: (e) => { apiKey = e.target.value; },
  });

  const workerInput = el('input', {
    class: 'wiz-input',
    style: 'width:100%;margin-bottom:12px;',
    type: 'url',
    placeholder: `카카오 워커 URL (비우면 기본 연결: ${DEFAULT_KAKAO_WORKER_URL.replace('https://', '')})`,
    value: workerUrl,
    onInput: (e) => { workerUrl = e.target.value; },
  });

  const card = el(
    'div',
    { class: 'modal-card' },
    el(
      'div',
      { class: 'wiz-top' },
      el('strong', { text: 'PLOT 설정 (BYOK · 지오코더)' }),
      el('button', { class: 'wiz-close-btn', type: 'button', text: '✕', onClick: close })
    ),
    el('p', {
      class: 'stop-vibe',
      style: 'margin-bottom:12px;',
      text: '카카오 지오코딩은 기본 연결되어 있어요. API 키를 넣으면 복붙 없이 위저드 5단계에서 바로 코스가 생성되며, 키는 이 기기에만 저장됩니다.',
    }),
    providerSelect,
    keyInput,
    workerInput,
    el(
      'div',
      { class: 'wiz-footer' },
      el('button', {
        class: 'btn-secondary',
        type: 'button',
        text: '성수 예시 코스 로드',
        onClick: () => {
          store.resetToSample();
          close();
          onToast('성수동 예시 코스를 불러왔어요.');
        },
      }),
      el('button', {
        class: 'btn-primary',
        type: 'button',
        text: '저장하기',
        onClick: () => {
          store.updateSettings({ byokProvider: provider, byokKey: apiKey.trim(), kakaoWorkerUrl: workerUrl.trim() });
          close();
          onToast('설정을 저장했어요.');
        },
      })
    )
  );

  openModalWithMotion(modalRoot, card);
}
