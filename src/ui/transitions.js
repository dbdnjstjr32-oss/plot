// UI 전환 애니메이션 헬퍼: 레이어 진입, 스텝 방향 슬라이드, 아코디언 및 모달 열기/닫기 제어.

const reducedMotion = () =>
  typeof window !== 'undefined' &&
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const MODAL_CLOSE_MS = 190;
const LAYER_ENTER_MS = 280;
const closeTimers = new WeakMap();

/**
 * hidden 상태가 false로 전환될 때 1회만 진입 클래스를 부여해 배경 리렌더 깜빡임을 방지한다.
 */
export function triggerLayerEnter(el, cls = 'is-entering', durationMs = LAYER_ENTER_MS) {
  if (!el || reducedMotion()) return;
  el.classList.remove(cls);
  void el.offsetWidth;
  el.classList.add(cls);
  clearTimeout(el._enterTimer);
  el._enterTimer = setTimeout(() => {
    el.classList.remove(cls);
  }, durationMs);
}

/**
 * 스텝/질문 전환 방향(1: 다음, -1: 이전, 0: 단계 전환)에 맞는 애니메이션 클래스를 반환한다.
 */
export function getStepTransitionClass(prevKey, nextKey, prevOrder, nextOrder) {
  if (!prevKey || prevKey === nextKey || reducedMotion()) return '';
  if (typeof prevOrder === 'number' && typeof nextOrder === 'number' && prevOrder !== nextOrder) {
    return nextOrder > prevOrder ? 'is-step-next' : 'is-step-prev';
  }
  return 'is-step-fade';
}

export function openModalWithMotion(modalRoot, card) {
  if (!modalRoot) return;
  const pending = closeTimers.get(modalRoot);
  if (pending) {
    clearTimeout(pending);
    closeTimers.delete(modalRoot);
  }
  modalRoot.classList.remove('is-open', 'is-closing');
  modalRoot.setAttribute('role', 'dialog');
  modalRoot.setAttribute('aria-modal', 'true');
  modalRoot.hidden = false;
  modalRoot.innerHTML = '';
  if (card) modalRoot.append(card);

  if (reducedMotion()) {
    modalRoot.classList.add('is-open');
    return;
  }
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      modalRoot.classList.add('is-open');
    });
  });
}

export function closeModalWithMotion(modalRoot) {
  if (!modalRoot || modalRoot.hidden) return;
  const finish = () => {
    closeTimers.delete(modalRoot);
    modalRoot.classList.remove('is-open', 'is-closing');
    modalRoot.hidden = true;
    modalRoot.removeAttribute('role');
    modalRoot.removeAttribute('aria-modal');
    modalRoot.innerHTML = '';
  };

  if (reducedMotion()) {
    finish();
    return;
  }

  modalRoot.classList.remove('is-open');
  modalRoot.classList.add('is-closing');
  const prev = closeTimers.get(modalRoot);
  if (prev) clearTimeout(prev);
  closeTimers.set(modalRoot, setTimeout(finish, MODAL_CLOSE_MS));
}
