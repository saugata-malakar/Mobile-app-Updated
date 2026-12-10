let deferredPromptEvent = null;
let isStandalone =
  typeof window !== 'undefined' &&
  (window.matchMedia?.('(display-mode: standalone)')?.matches ||
    window.navigator?.standalone === true);

const listeners = new Set();

function notify() {
  const snapshot = {
    canPrompt: Boolean(deferredPromptEvent),
    isInstalled: Boolean(isStandalone),
  };
  listeners.forEach((fn) => fn(snapshot));
}

export function initPwaListeners() {
  if (typeof window === 'undefined') return;
  if (!window.__dcPwaBound) {
    window.__dcPwaBound = true;
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPromptEvent = e;
      notify();
    });
    window.addEventListener('appinstalled', () => {
      deferredPromptEvent = null;
      isStandalone = true;
      notify();
    });
  }
}

export function registerPwaServiceWorker() {
  initPwaListeners();
  if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register('/sw.js')
        .then((reg) => {
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              reg.update().catch(() => {});
            }
          });
        })
        .catch(() => {});
    });
  }
}

export function subscribePwaState(cb) {
  initPwaListeners();
  listeners.add(cb);
  cb({
    canPrompt: Boolean(deferredPromptEvent),
    isInstalled: Boolean(isStandalone),
  });
  return () => listeners.delete(cb);
}

export async function triggerPwaInstall() {
  if (!deferredPromptEvent) {
    return { outcome: 'manual' };
  }
  const promptEvt = deferredPromptEvent;
  deferredPromptEvent = null;
  await promptEvt.prompt();
  const choice = await promptEvt.userChoice.catch(() => ({ outcome: 'dismissed' }));
  if (choice?.outcome === 'accepted') {
    isStandalone = true;
  }
  notify();
  return { outcome: choice?.outcome || 'dismissed' };
}
