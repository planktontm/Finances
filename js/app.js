// app.js — Starts the app: loads your data from the phone, sets the theme,
// and connects the tabs at the bottom of the screen.

import { loadAll, store } from './store.js';
import { register, go } from './nav.js';
import { applyTheme } from './theme.js';
import { toast, openSheet } from './ui.js';
import { el } from './util.js';
import * as transactions from './screens/transactions.js';
import * as importer from './screens/import.js';
import * as settings from './screens/settings.js';

register('transactions', 'Transactions', transactions);
register('import', 'Import', importer);
register('settings', 'Settings', settings);

// Show any unexpected error on screen, so you can tell me what happened
window.addEventListener('error', (e) => toast('Something went wrong: ' + (e.message || 'unknown error'), { error: true }));
window.addEventListener('unhandledrejection', (e) => toast('Something went wrong: ' + (e.reason?.message || e.reason || 'unknown error'), { error: true }));

async function start() {
  document.querySelectorAll('.tab').forEach((b) => b.addEventListener('click', () => go(b.dataset.tab)));
  document.getElementById('privacy-btn').addEventListener('click', () => openSheet('Your data stays here', el('div', {},
    el('p', { class: 'sheet-text', text: 'Everything you import is stored only in Chrome on this phone. There is no server and no account.' }),
    el('p', { class: 'sheet-text', text: 'The app is locked so it cannot contact any website — not even the one it was installed from. Your statements are read here and never uploaded.' }))));
  try {
    await loadAll();
  } catch (e) {
    document.getElementById('view').textContent = "Couldn't open the app's storage: " + (e.message || e);
    return;
  }
  applyTheme(store.settings.theme || 'auto');
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => applyTheme(store.settings.theme || 'auto'));
  go(store.txns.length ? 'transactions' : 'import');
}

start();
