// sw.js — The "service worker": keeps a copy of the app's own files on the
// phone, so the app opens with no internet at all.
//
// - It only ever stores and serves this app's files (HTML, CSS, scripts,
//   icons). It never sees, stores or sends your data.
// - When you're online, Chrome itself checks now and then whether a newer
//   version of this file is on the website. A new version downloads quietly
//   but waits: it only takes over when you tap "Update" in the app.
// - The list of files and the version below are filled in by a tool
//   (tools/stamp_sw.py) whenever the app changes, so a change always
//   counts as a new version.

// VERSION-START (filled in by tools/stamp_sw.py, don't edit by hand)
const VERSION = '0542658d6bac';
const FILES = [
  'css/app.css',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/icon.svg',
  'index.html',
  'js/analytics.js',
  'js/app.js',
  'js/backup.js',
  'js/categories.js',
  'js/charts.js',
  'js/csv.js',
  'js/db.js',
  'js/derive.js',
  'js/filters.js',
  'js/nav.js',
  'js/offline.js',
  'js/ofx.js',
  'js/parse.js',
  'js/screens/backups.js',
  'js/screens/budgets.js',
  'js/screens/dashboard.js',
  'js/screens/import.js',
  'js/screens/recurring.js',
  'js/screens/settings.js',
  'js/screens/transactions.js',
  'js/store.js',
  'js/theme.js',
  'js/ui.js',
  'js/util.js',
  'js/xlsx.js',
  'manifest.webmanifest',
];
// VERSION-END

const CACHE = `finances-${VERSION}`;

// Install: save a copy of every file (straight from the website, not an old copy)
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  // No skipWaiting() here: a new version waits until you tap "Update".
});

// Take over: remove copies of older versions
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k.startsWith('finances-') && k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

// You tapped "Update": the waiting version takes over (the page then reloads)
self.addEventListener('message', (event) => {
  if (event.data === 'update-now') self.skipWaiting();
});

// Serve the app's files from the saved copy. Each version serves its own
// copy, so files from two versions are never mixed.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  event.respondWith(caches.open(CACHE).then(async (cache) => {
    if (req.mode === 'navigate') {
      const page = await cache.match(new URL('index.html', self.registration.scope).href);
      if (page) return page;
    }
    return (await cache.match(req, { ignoreSearch: true })) || fetch(req);
  }));
});
