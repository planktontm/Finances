// offline.js — The app's offline copy and updates, seen from the page:
//   - turns on the offline copy (sw.js) so the app opens with no internet
//   - notices when a new version has downloaded, so the app can show an
//     "Update" button; nothing changes until you tap it
//   - remembers Chrome's "install this app" offer for the Settings button
//   - asks Chrome to protect the app's storage from automatic clean-up
// Your data (in IndexedDB) is never touched by any of this.

let registration = null;
let installOffer = null;  // Chrome's install prompt, kept until you tap "Install app"
let updating = false;     // true once you tapped "Update"
let updatedElsewhere = false; // another window of the app installed a new version
let changed = () => {};

export function startOffline(onChange) {
  changed = onChange;
  if (!('serviceWorker' in navigator)) return;
  const hadOfflineCopy = !!navigator.serviceWorker.controller;
  // When a new version finishes downloading (only counts as an update if an older version is running)
  const watch = (incoming) => incoming?.addEventListener('statechange', () => {
    if (incoming.state === 'installed' && navigator.serviceWorker.controller) changed();
  });
  navigator.serviceWorker.register('sw.js').then((reg) => {
    registration = reg;
    watch(reg.installing); // it may have started downloading before we were listening
    reg.addEventListener('updatefound', () => watch(reg.installing));
    changed();
  }).catch(() => { /* e.g. a private window: the app still works, just not offline */ });
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // You tapped "Update": reload into the new version
    if (updating) { location.reload(); return; }
    // Otherwise: either the offline copy just turned on for the first time, or you
    // updated in another window of the app (this one still runs the old code)
    if (hadOfflineCopy) updatedElsewhere = true;
    changed();
  });
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installOffer = e; changed(); });
  addEventListener('appinstalled', () => { installOffer = null; changed(); });
}

// Is the offline copy running this page?
export const worksOffline = () => !!navigator.serviceWorker?.controller;
// Has a new version downloaded and is waiting for "Update"?
export const updateReady = () => !!(registration?.waiting && navigator.serviceWorker.controller);
// Was the app updated in another window, so this one should reload?
export const reloadNeeded = () => updatedElsewhere;

export function applyUpdate() {
  if (!registration?.waiting) return;
  updating = true;
  registration.waiting.postMessage('update-now');
}

// "Check for updates": asks the website for a newer version of the app's code
// (nothing of yours is sent). Returns 'ready', 'latest', 'offline', 'failed'
// (a new version started downloading but didn't finish) or 'unavailable'.
export async function checkForUpdate() {
  if (!registration) return 'unavailable';
  if (!navigator.onLine) return 'offline';
  try { await registration.update(); } catch { return 'offline'; }
  const incoming = registration.installing;
  if (incoming) {
    await new Promise((resolve) => {
      const done = () => { if (incoming.state === 'installed' || incoming.state === 'redundant' || incoming.state === 'activated') resolve(); };
      incoming.addEventListener('statechange', done);
      done();
    });
    if (incoming.state === 'redundant') return 'failed';
  }
  return updateReady() ? 'ready' : 'latest';
}

/* ---------------- Installing on the home screen ---------------- */
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches;
export const canInstall = () => !!installOffer;
export async function install() {
  if (!installOffer) return false;
  const offer = installOffer;
  installOffer = null;
  offer.prompt();
  const { outcome } = await offer.userChoice;
  changed();
  return outcome === 'accepted';
}

/* ---------------- Protecting storage ----------------
   Chrome may clear a website's storage when the phone runs low on space,
   unless the site is "persistent". Installed apps usually are. We ask once
   there's data to protect. (Chrome decides by itself; there's no pop-up.) */
export async function protectStorage() {
  try {
    if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist();
  } catch { /* not supported: nothing to do */ }
}
export async function storageProtected() {
  try { return !!(await navigator.storage?.persisted?.()); } catch { return false; }
}
