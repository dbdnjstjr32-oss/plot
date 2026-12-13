// 앱인토스(Apps in Toss) WebView 런타임 브릿지.
//
// 일반 브라우저(PWA)나 Capacitor 앱에서는 window.ReactNativeWebView가 없으므로 기존 Web API로 동작한다.
// 토스 미니앱(.ait)으로 빌드할 때만 scripts/build-ait.mjs가 @apps-in-toss/web-framework를
// vendor/apps-in-toss.js로 번들하고, 여기서 동적 import로 불러 사용한다.

let sdkPromise = null;

export function isTossMiniApp() {
  return typeof window !== 'undefined' && window.ReactNativeWebView != null;
}

export async function loadTossSdk() {
  if (!isTossMiniApp()) return null;
  if (!sdkPromise) {
    sdkPromise = import('../../vendor/apps-in-toss.js').catch(() => null);
  }
  return sdkPromise;
}

function applySafeAreaInsets(insets) {
  if (!insets || typeof document === 'undefined') return;
  const style = document.documentElement.style;
  if (Number.isFinite(insets.top)) style.setProperty('--safe-area-inset-top', `${insets.top}px`);
  if (Number.isFinite(insets.bottom)) style.setProperty('--safe-area-inset-bottom', `${insets.bottom}px`);
  if (Number.isFinite(insets.left)) style.setProperty('--safe-area-inset-left', `${insets.left}px`);
  if (Number.isFinite(insets.right)) style.setProperty('--safe-area-inset-right', `${insets.right}px`);
}

export async function openExternalUrl(url) {
  if (!url) return;
  if (isTossMiniApp()) {
    const sdk = await loadTossSdk();
    if (typeof sdk?.openURL === 'function') {
      try {
        await sdk.openURL(url);
        return;
      } catch {
        /* fallback to window.open */
      }
    }
  }
  window.open(url, '_blank', 'noopener,noreferrer');
}

export async function copyTextSafe(text) {
  const s = String(text ?? '');
  if (!s) return false;
  if (isTossMiniApp()) {
    const sdk = await loadTossSdk();
    if (typeof sdk?.setClipboardData === 'function') {
      try {
        await sdk.setClipboardData(s);
        return true;
      } catch {
        /* fallback */
      }
    }
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(s);
      return true;
    } catch {
      /* fallback */
    }
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = s;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

export async function saveBase64ImageInToss(dataUrl, fileName) {
  if (!isTossMiniApp() || !dataUrl) return false;
  const sdk = await loadTossSdk();
  const saveFn = sdk?.saveBase64Data ?? sdk?.File?.saveBase64;
  if (typeof saveFn !== 'function') return false;
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  await saveFn({ data: base64, fileName, mimeType: 'image/png' });
  return true;
}

export async function getCurrentPositionSmart(onSuccess, onError) {
  if (isTossMiniApp()) {
    const sdk = await loadTossSdk();
    if (typeof sdk?.getCurrentLocation === 'function') {
      try {
        if (typeof sdk.getCurrentLocation.getPermission === 'function') {
          let perm = await sdk.getCurrentLocation.getPermission();
          if (perm !== 'allowed' && typeof sdk.getCurrentLocation.openPermissionDialog === 'function') {
            perm = await sdk.getCurrentLocation.openPermissionDialog();
          }
          if (perm !== 'allowed') {
            onError?.();
            return;
          }
        }
        const loc = await sdk.getCurrentLocation({ accuracy: sdk.Accuracy?.Balanced ?? 3 });
        if (Number.isFinite(loc?.coords?.latitude) && Number.isFinite(loc?.coords?.longitude)) {
          onSuccess(loc);
          return;
        }
      } catch {
        /* try navigator fallback */
      }
    }
    if (typeof sdk?.startUpdateLocation === 'function' && sdk?.Accuracy) {
      try {
        if (typeof sdk.startUpdateLocation.getPermission === 'function') {
          let perm = await sdk.startUpdateLocation.getPermission();
          if (perm !== 'allowed' && typeof sdk.startUpdateLocation.openPermissionDialog === 'function') {
            perm = await sdk.startUpdateLocation.openPermissionDialog();
          }
          if (perm !== 'allowed') {
            onError?.();
            return;
          }
        }
        let settled = false;
        const unsub = sdk.startUpdateLocation({
          options: { accuracy: sdk.Accuracy.Balanced, timeInterval: 2000, distanceInterval: 5 },
          onEvent: (loc) => {
            if (settled) return;
            settled = true;
            if (typeof unsub === 'function') unsub();
            onSuccess(loc);
          },
          onError: () => {
            if (settled) return;
            settled = true;
            if (typeof unsub === 'function') unsub();
            onError?.();
          },
        });
        return;
      } catch {
        /* fallback */
      }
    }
  }

  if (!navigator.geolocation) {
    onError?.(new Error('geolocation_unsupported'));
    return;
  }
  navigator.geolocation.getCurrentPosition(onSuccess, onError, { enableHighAccuracy: false, timeout: 8000 });
}

export function initTossMiniApp({ store, closeModal }) {
  if (!isTossMiniApp() || typeof document === 'undefined') return;
  document.documentElement.classList.add('toss-shell');

  document.addEventListener(
    'click',
    (e) => {
      if (!(e.target instanceof Element)) return;
      const anchor = e.target.closest('a[href]');
      if (!anchor) return;
      const href = anchor.getAttribute('href');
      if (!href || !/^https?:\/\//i.test(href)) return;
      if (anchor.getAttribute('target') === '_blank' || anchor.hostname !== location.hostname) {
        e.preventDefault();
        openExternalUrl(href);
      }
    },
    true
  );

  loadTossSdk().then((sdk) => {
    if (!sdk) return;

    try {
      const initial = sdk.SafeArea?.get?.() ?? sdk.getSafeAreaInsets?.();
      if (initial) applySafeAreaInsets(initial);
      sdk.SafeArea?.subscribe?.({ onEvent: (insets) => applySafeAreaInsets(insets) });
    } catch {
      /* ignore if unsupported */
    }

    const addBackListener = sdk.graniteEvent?.addEventListener;
    if (typeof addBackListener !== 'function') return;

    let unsubBack = null;
    const isModalOpen = () => {
      const m = document.getElementById('modal-root');
      return Boolean(m && !m.hidden);
    };
    const needsBackIntercept = () => {
      if (isModalOpen()) return true;
      const s = store.getState();
      return s.mode !== 'home';
    };

    const handleBack = () => {
      if (isModalOpen()) {
        closeModal?.();
        return;
      }
      const s = store.getState();
      if (s.mode === 'wizard') {
        if (s.wizardStep > 1) store.setWizardStep(s.wizardStep - 1);
        else store.openHome();
        return;
      }
      if (s.mode === 'pick') {
        const p = s.pick;
        if (p.stage === 'akinator') {
          if (p.history?.length) store.undoPickAnswer();
          else store.resetPickToSetup();
        } else if ((p.setupStep || 1) > 1) {
          store.setPickSetupStep(p.setupStep - 1);
        } else {
          store.openHome();
        }
        return;
      }
      if (s.mode === 'course') {
        if (s.expandedBackupStopId) {
          store.toggleBackupDrawer(s.expandedBackupStopId);
          return;
        }
        store.openHome();
        return;
      }
      sdk.closeView?.().catch?.(() => {});
    };

    const syncBackSubscription = () => {
      const need = needsBackIntercept();
      if (need && !unsubBack) {
        unsubBack = addBackListener('backEvent', {
          onEvent: handleBack,
          onError: () => {},
        });
      } else if (!need && unsubBack) {
        const fn = unsubBack;
        unsubBack = null;
        try {
          fn();
        } catch {
          /* ignore */
        }
      }
    };

    store.subscribe(syncBackSubscription);
    const modalRoot = document.getElementById('modal-root');
    if (modalRoot) {
      new MutationObserver(syncBackSubscription).observe(modalRoot, {
        attributes: true,
        attributeFilter: ['hidden'],
      });
    }
    syncBackSubscription();
  });
}
