/** Регистрирует офлайн-сборку и хранит события установки на время жизни страницы. */
interface InstallPrompt extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
const standalone = window.matchMedia('(display-mode: standalone)');
let promptEvent: InstallPrompt | undefined;
let snapshot = {
  installed: standalone.matches || !!(navigator as Navigator & { standalone?: boolean }).standalone,
  ready: false,
  update: false,
  offlineReady: false,
  failed: false,
  busy: false,
  accepted: false,
};
const listeners = new Set<() => void>();
function change(patch: Partial<typeof snapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach((fn) => fn());
}
export function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
export const getStatus = () => snapshot;

let canUpdate = () => false;
export function guardUpdates(isIdle: () => boolean) {
  canUpdate = isIdle;
  return () => { canUpdate = () => false; };
}

function idleMenu() {
  return canUpdate() && !document.querySelector('dialog[open]');
}

window.addEventListener('beforeinstallprompt', (event) => {
  if (snapshot.installed) return;
  event.preventDefault();
  promptEvent = event as InstallPrompt;
  change({ ready: true, accepted: false });
});
function installed() {
  promptEvent = undefined;
  change({ installed: true, ready: false, busy: false, accepted: false });
}
window.addEventListener('appinstalled', installed);
standalone.addEventListener?.('change', () => {
  if (standalone.matches) installed();
});
export async function install() {
  const event = promptEvent;
  if (!event || snapshot.busy) return 'unavailable';
  promptEvent = undefined;
  change({ ready: false, busy: true });
  try {
    await event.prompt();
    const { outcome } = await event.userChoice;
    if (outcome === 'accepted' && !snapshot.installed) change({ accepted: true });
    return outcome;
  } catch {
    return 'error';
  } finally {
    change({ busy: false });
  }
}
if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
  const scope = import.meta.env.BASE_URL;
  const workers = navigator.serviceWorker;
  let registration: ServiceWorkerRegistration | undefined;
  let unlock: (() => void) | undefined;
  let prepared: ServiceWorker | undefined;
  workers.addEventListener('message', event => {
    const port = event.ports[0];
    const worker = registration?.waiting;
    if (!port || !worker || event.source !== worker || event.data?.type !== 'fiefdom:prepare-update') return;
    const root = document.getElementById('root');
    if (!root || root.inert || !idleMenu() || Date.now() >= event.data.deadline) {
      port.postMessage(false);
      port.close();
      return;
    }
    // Удерживаем меню до смены worker, чтобы между голосованием и активацией нельзя было начать партию.
    root.inert = true;
    prepared = worker;
    const release = () => {
      window.clearTimeout(timer);
      worker.removeEventListener('statechange', onState);
      port.close();
      root.inert = false;
      prepared = undefined;
      unlock = undefined;
    };
    const onState = () => { if (worker.state === 'redundant') release(); };
    const timer = window.setTimeout(() => {
      if (worker.state === 'installed' || worker.state === 'redundant') release();
    }, Math.max(0, event.data.deadline - Date.now()) + 5000);
    unlock = release;
    worker.addEventListener('statechange', onState);
    port.onmessage = reply => { if (reply.data === 'cancel') release(); };
    port.postMessage(true);
  });
  workers.addEventListener('controllerchange', () => {
    const reload = prepared === workers.controller && idleMenu();
    unlock?.();
    if (reload) {
      window.location.reload();
      return;
    }
    change({ offlineReady: Boolean(workers.controller), update: false, failed: false });
  });
  void workers
    .register(scope + 'sw.js', { scope, updateViaCache: 'none' })
    .then((reg) => {
      registration = reg;
      const tryUpdate = () => {
        if (!prepared && workers.controller && idleMenu()) reg.waiting?.postMessage({ type: 'fiefdom:try-update' });
      };
      window.setInterval(tryUpdate, 5000);
      function watch() {
        const worker = reg.installing;
        worker?.addEventListener('statechange', () => {
          if (worker.state === 'installed' && reg.waiting && workers.controller) {
            change({ update: true, failed: false });
            tryUpdate();
          }
          if (worker.state === 'redundant' && !reg.waiting) change({ failed: true });
        });
      }
      change({ offlineReady: Boolean(workers.controller), update: Boolean(reg.waiting && workers.controller) });
      watch();
      reg.addEventListener('updatefound', watch);
      let last = Date.now();
      const checkUpdate = () => {
        last = Date.now();
        void reg.update().catch(() => {
          /* повтор при следующем возвращении */
        });
      };
      window.addEventListener('online', checkUpdate);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden && Date.now() - last > 3600000) checkUpdate();
      });
    })
    .catch(() => change({ failed: true }));
}
