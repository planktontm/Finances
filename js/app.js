// app.js — Starts the app: loads your data from the phone, sets the theme,
// and connects the tabs at the bottom of the screen.

import { loadAll, store } from './store.js';
import { register, go, refresh, currentScreen } from './nav.js';
import { applyTheme } from './theme.js';
import { toast, openSheet, once } from './ui.js';
import { el, add, icon } from './util.js';
import { startOffline, updateReady, applyUpdate, reloadNeeded, protectStorage } from './offline.js';
import * as dashboard from './screens/dashboard.js';
import * as transactions from './screens/transactions.js';
import * as importer from './screens/import.js';
import * as settings from './screens/settings.js';

// The tab says "Activity" (short enough for four tabs); the screen's title says "Transactions"
register('dashboard', 'Overview', dashboard);
register('transactions', 'Transactions', transactions);
register('import', 'Import', importer);
register('settings', 'Settings', settings);

// Show any unexpected error on screen, so you can tell me what happened
window.addEventListener('error', (e) => toast('Something went wrong: ' + (e.message || 'unknown error'), { error: true }));
window.addEventListener('unhandledrejection', (e) => toast('Something went wrong: ' + (e.reason?.message || e.reason || 'unknown error'), { error: true }));

async function start() {
  // Chrome keeps the back-history notes of a page across a reload. Start clean,
  // so an old note (from a sheet or a drill-in) can't confuse the back gesture.
  history.replaceState(null, '');
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab, { fromTab: true })));
  document.getElementById('privacy-btn').addEventListener('click', () => openSheet('Your data stays here', el('div', {},
    el('p', { class: 'sheet-text', text: 'Everything you import is stored only in Chrome on this phone. There is no server and no account.' }),
    el('p', { class: 'sheet-text', text: 'The app is locked so it cannot contact any website — not even the one it was installed from. Your statements are read here and never uploaded.' }),
    el('p', { class: 'sheet-text', text: 'Once opened, the app keeps a copy of its own code on the phone and works with no internet. When you\'re online, Chrome checks the website now and then for a newer version of that code (nothing of yours is sent). A new version only installs when you tap Update.' }))));
  // "A new version is ready [Update] [×]" — shown above the tabs when an update has downloaded.
  // × hides it (Settings still offers "Update now"). It never shows while an import is
  // half done, so it can't cover the Save button or throw away unsaved work (see app.css).
  let dismissed = false;
  const barText = el('span');
  const barButton = el('button', { class: 'btn btn-primary' });
  const updateBar = el('div', { class: 'update-bar', role: 'status', hidden: true },
    barText, barButton,
    el('button', { class: 'icon-btn', 'aria-label': 'Hide this message', onclick: () => { dismissed = true; updateBar.hidden = true; } }, icon('close', 20)));
  add(document.body, updateBar);
  startOffline(() => {
    if (reloadNeeded()) {
      // Updated in another window: this window still runs the old version
      barText.textContent = 'The app was updated in another window.';
      barButton.textContent = 'Reload';
      barButton.onclick = () => location.reload();
    } else {
      barText.textContent = 'A new version of the app is ready.';
      barButton.textContent = 'Update';
      barButton.onclick = once(async () => applyUpdate());
    }
    updateBar.hidden = dismissed || !(updateReady() || reloadNeeded());
    if (currentScreen() === 'settings') refresh(); // its "App on this phone" section shows this too
  });
  try {
    await loadAll();
  } catch (e) {
    document.getElementById('view').textContent = "Couldn't open the app's storage: " + (e.message || e);
    return;
  }
  applyTheme(store.settings.theme || 'auto');
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(store.settings.theme || 'auto'));
  if (store.txns.length) protectStorage();
  go(store.txns.length ? 'dashboard' : 'import');
}

start();
