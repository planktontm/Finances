// screens/settings.js — Appearance, budgets, backups, accounts, categories,
// rules, saved file setups, the app's offline/install status, storage info
// and "delete all data".

import { el, fill, icon, normText, APP_VERSION } from '../util.js';
import { store, ofxLinksOf, catById, setSetting, saveCategory, deleteCategory, saveRule, deleteRule, deleteAccount, newId, eraseEverything } from '../store.js';
import { openSheet, closeSheet, toast, bubble, segmented, field, confirmSheet, typeLabel, categoryGrid, once } from '../ui.js';
import { refresh } from '../nav.js';
import { openAccountEditor } from './import.js';
import { openRecurringReview } from './recurring.js';
import { applyTheme } from '../theme.js';
import { CORE_CATEGORY_IDS } from '../categories.js';
import { openBudgetSheet, budgetSummary } from './budgets.js';
import { openBackupSheet, restorePicker, lastBackupText } from './backups.js';
import { worksOffline, isInstalled, canInstall, install, checkForUpdate, updateReady, applyUpdate, storageProtected } from '../offline.js';

export function render(root) {
  const count = (pred) => store.txns.filter(pred).length;
  const userRules = store.rules.filter((r) => !r.starter).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const starter = store.rules.filter((r) => r.starter);

  fill(root,
    section('Appearance',
      segmented([{ value: 'auto', label: 'Match phone' }, { value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }],
        store.settings.theme || 'auto', async (v) => { await setSetting('theme', v); applyTheme(v); })),

    section('Budgets',
      el('div', { class: 'rows' }, row(el('span', { class: 'row-icon' }, icon('dollar')), 'Monthly budgets', budgetSummary(), () => openBudgetSheet(() => refresh())))),

    section('Backup & restore',
      el('p', { class: 'muted small', text: `${lastBackupText()}. A backup is a password-locked file in your Downloads folder. It's the only way to get your data back if this phone is lost or Chrome's data is cleared.` }),
      el('button', { class: 'btn btn-wide btn-primary', disabled: !store.txns.length, onclick: () => openBackupSheet(() => refresh()) }, icon('lock'), 'Make a backup'),
      restorePicker(),
      el('label', { for: 'restore-picker', class: 'btn btn-wide', role: 'button', tabindex: '0',
        onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') document.getElementById('restore-picker')?.click(); } }, icon('upload'), 'Restore a backup')),

    section('Accounts',
      store.accounts.length ? el('div', { class: 'rows' }, store.accounts.map((a) => row(
        el('span', { class: 'row-icon' }, icon('bank')),
        a.name, `${typeLabel(a.type)}${ofxLinksOf(a).map((l) => ` · \u2022\u2022${l.last4}`).join('')} · ${count((t) => t.account === a.id)} transactions`,
        () => openAccountActions(a)))) : el('p', { class: 'muted', text: 'No accounts yet. You can add them here or while importing.' }),
      el('button', { class: 'btn btn-wide', onclick: () => openAccountEditor(null, () => refresh()) }, icon('plus'), 'Add account')),

    section('Categories',
      el('div', { class: 'rows' }, store.categories.map((c) => row(bubble(c, 'small'), c.name,
        `${count((t) => t.category === c.id)} transactions${c.kind === 'transfer' ? ' · not counted as spending' : c.kind === 'income' ? ' · money in' : c.kind === 'saving' ? ' · put into savings' : ''}`,
        () => openCategoryEditor(c)))),
      el('button', { class: 'btn btn-wide', onclick: () => openCategoryEditor(null) }, icon('plus'), 'Add category')),

    section('Rules',
      el('p', { class: 'muted small', text: 'A rule puts every transaction whose description contains a keyword into a category. Your rules always win over the starter rules, and never change a category you picked by hand.' }),
      userRules.length ? el('div', { class: 'rows' }, userRules.map((r) => ruleRow(r))) : el('p', { class: 'muted', text: 'No rules of your own yet. Fix a transaction\'s category and the app will offer to make one.' }),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn', onclick: () => openRuleEditor(null) }, icon('plus'), 'Add rule'),
        el('button', { class: 'btn', onclick: () => openStarterRules() }, `Starter rules (${starter.length})`))),

    section('Repeating charges',
      el('p', { class: 'muted small', text: `${store.recurring.length} found in your statements.` }),
      el('button', { class: 'btn btn-wide', onclick: () => openRecurringReview(() => refresh()) }, icon('repeat'), 'Review repeating charges')),

    section('Saved file setups',
      el('p', { class: 'muted small', text: `${savedLayouts()} column setup(s) remembered for non-TD files.` }),
      el('button', { class: 'btn btn-wide', disabled: !savedLayouts(), onclick: once(async () => {
        await setSetting('formats', {}); toast('Forgotten. You\'ll be asked again next import.'); refresh();
      }) }, 'Forget saved setups')),

    appSection(),

    storageSection(),

    el('p', { class: 'version', text: `Finances · Stage ${APP_VERSION} · runs entirely on this phone` }));
}

// Each layout is stored once per account type too; count each layout once
const savedLayouts = () => new Set(Object.keys(store.settings.formats || {}).map((k) => k.replace(/\|(chequing|savings|credit)$/, ''))).size;

const section = (title, ...children) => el('section', { class: 'card' }, el('h2', { class: 'card-title', text: title }), ...children);

function row(lead, title, sub, onclick) {
  return el('button', { class: 'row', onclick }, lead,
    el('span', { class: 'row-text' }, el('span', { class: 'row-title', text: title }), sub ? el('span', { class: 'row-sub', text: sub }) : null),
    icon('right', 18));
}

function ruleRow(r, onDone) {
  const c = catById(r.category);
  return row(bubble(c, 'small'), r.keyword, `→ ${c.name}${r.sign === 'in' ? ' (money in only)' : r.sign === 'out' ? ' (money out only)' : ''}`, () => openRuleEditor(r, onDone));
}

/* ---------------- Accounts ---------------- */
function openAccountActions(a) {
  const n = store.txns.filter((t) => t.account === a.id).length;
  openSheet(a.name, el('div', {},
    el('button', { class: 'btn btn-wide', onclick: once(async () => { await closeSheet(); openAccountEditor(a, () => refresh()); }) }, icon('edit'), 'Rename or change type'),
    el('button', { class: 'btn btn-wide btn-danger-outline', onclick: once(async () => {
      await closeSheet();
      const ok = await confirmSheet({ title: 'Delete account?', message: `This removes "${a.name}" and its ${n} transactions from this phone.`, confirmLabel: 'Delete', danger: true });
      if (ok) { await deleteAccount(a); toast('Account deleted'); refresh(); }
    }) }, icon('trash'), 'Delete account and its transactions')));
}

/* ---------------- Categories ---------------- */
const EMOJIS = ['🍔', '🛒', '☕', '🚗', '⛽', '🚌', '🎬', '🎮', '🎵', '📺', '🛍️', '👕', '💡', '🏠', '📱', '💊', '🏋️', '🐾', '✈️', '🏨', '🎁', '🎓', '👶', '💼', '💰', '📦', '🔄', '❤️', '🧾', '🔧'];

function openCategoryEditor(cat) {
  const isNew = !cat;
  const c = cat || { id: newId('c:'), name: '', slot: 1, emoji: '📦', kind: 'spend' };
  let slot = c.slot;
  let emoji = c.emoji;
  const name = el('input', { class: 'input', value: c.name, maxlength: '30', placeholder: 'e.g. Pets' });
  const swatches = el('div', { class: 'swatches' });
  const emojis = el('div', { class: 'emoji-grid' });
  const drawPickers = () => {
    fill(swatches, [1, 2, 3, 4, 5, 6, 7, 8, 0].map((s) => el('button', {
      class: 'swatch' + (s === slot ? ' on' : ''), style: { '--cat': `var(--c${s})` }, 'aria-label': `Colour ${s || 'grey'}`,
      onclick: () => { slot = s; drawPickers(); },
    })));
    fill(emojis, EMOJIS.map((e) => el('button', { class: 'emoji' + (e === emoji ? ' on' : ''), text: e, onclick: () => { emoji = e; drawPickers(); } })));
  };
  drawPickers();
  const canDelete = !isNew && !CORE_CATEGORY_IDS.includes(c.id);
  openSheet(isNew ? 'New category' : 'Edit category', el('div', {},
    field('Name', name),
    el('span', { class: 'field-label', text: 'Colour' }), swatches,
    el('p', { class: 'muted small', text: 'Categories can share a colour. Each colour stays the same in every list and chart.' }),
    el('span', { class: 'field-label', text: 'Icon' }), emojis,
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(async () => {
      if (!name.value.trim()) { name.focus(); return; }
      Object.assign(c, { name: name.value.trim(), slot, emoji });
      await saveCategory(c);
      await closeSheet(); toast('Category saved'); refresh();
    }) }, 'Save'),
    canDelete ? el('button', { class: 'btn btn-wide btn-danger-outline', onclick: once(async () => {
      await closeSheet();
      const n = store.txns.filter((t) => t.category === c.id).length;
      const ok = await confirmSheet({ title: `Delete ${c.name}?`, message: `Its ${n} transactions will be re-sorted automatically, and rules that point to it will be removed.`, confirmLabel: 'Delete', danger: true });
      if (ok) { await deleteCategory(c); toast('Category deleted'); refresh(); }
    }) }, icon('trash'), 'Delete category') : null));
}

/* ---------------- Rules ---------------- */
function openRuleEditor(rule, onDone) {
  const r = rule || { id: newId('u:'), keyword: '', category: 'food', sign: 'any', starter: false };
  let category = r.category;
  const kw = el('input', { class: 'input', value: r.keyword, autocapitalize: 'characters', placeholder: 'e.g. SAFEWAY' });
  const grid = el('div');
  const drawGrid = () => fill(grid, categoryGrid(category, (id) => { category = id; drawGrid(); }));
  drawGrid();
  openSheet(rule ? (r.starter ? 'Starter rule' : 'Edit rule') : 'New rule', el('div', {},
    field('Descriptions containing', kw, 'Matches the start of a word: "SAFEWAY" matches "SAFEWAY #4512".'),
    el('span', { class: 'field-label', text: 'Go into' }), grid,
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(async () => {
      if (!normText(kw.value)) { kw.focus(); return; }
      // Editing a starter rule turns it into one of your own rules
      Object.assign(r, { keyword: kw.value.trim().toUpperCase(), category, starter: false, createdAt: r.createdAt || Date.now() });
      // Income rules only match money coming in; fee rules keep "money out only"
      const kind = catById(category).kind;
      r.sign = kind === 'income' ? 'in' : r.sign === 'out' && kind === 'spend' ? 'out' : 'any';
      const changed = await saveRule(r);
      await closeSheet(); toast(changed ? `Rule saved · ${changed} updated` : 'Rule saved'); refresh(); onDone?.();
    }) }, 'Save rule'),
    rule ? el('button', { class: 'btn btn-wide btn-danger-outline', onclick: once(async () => {
      const changed = await deleteRule(r);
      await closeSheet(); toast(changed ? `Rule deleted · ${changed} re-sorted` : 'Rule deleted'); refresh(); onDone?.();
    }) }, icon('trash'), 'Delete rule') : null));
}

function openStarterRules() {
  const search = el('input', { class: 'input', type: 'search', placeholder: 'Search keywords' });
  const list = el('div', { class: 'rows' });
  const draw = () => {
    const q = normText(search.value);
    const rules = store.rules.filter((r) => r.starter && (!q || normText(r.keyword).includes(q) || normText(catById(r.category).name).includes(q)))
      .sort((a, b) => a.keyword.localeCompare(b.keyword));
    fill(list, rules.map((r) => ruleRow(r, draw))); // all of them; the list redraws after an edit (#23, #6)
  };
  search.addEventListener('input', draw);
  draw();
  openSheet('Starter rules', el('div', {},
    el('p', { class: 'sheet-text', text: 'Common Canadian merchants, to get you started. Tap one to change or delete it.' }),
    search, list));
}

/* ---------------- Storage & privacy ---------------- */
/* ---------------- The app on this phone: offline, install, updates ---------------- */
function appSection() {
  const status = (ok, yes, no) => el('p', { class: 'status-item' + (ok ? ' ok' : '') }, icon(ok ? 'check' : 'alert', 18), el('span', { text: ok ? yes : no }));
  let installPart;
  if (isInstalled()) installPart = status(true, 'Installed on this phone', '');
  else if (canInstall()) {
    installPart = el('button', { class: 'btn btn-wide btn-primary', onclick: once(async () => { if (await install()) toast('Installed. Open it from your home screen.'); refresh(); }) },
      icon('plus'), 'Install app on this phone');
  } else {
    installPart = el('p', { class: 'muted small', text: 'To install: open Chrome\'s menu (⋮) and tap "Install app" or "Add to Home screen".' });
  }
  return section('App on this phone',
    status(worksOffline(), 'Works with no internet', 'Getting ready to work offline. Open the app once more while online.'),
    installPart,
    // A new version waiting: this button installs it; otherwise it checks for one
    updateReady()
      ? el('button', { class: 'btn btn-wide btn-primary', onclick: once(async () => applyUpdate()) }, icon('repeat'), 'Update now')
      : el('button', { class: 'btn btn-wide', onclick: once(async () => {
        const r = await checkForUpdate();
        toast({ ready: 'A new version is ready.', latest: 'You have the latest version.',
          failed: "The update didn't finish downloading. Try again with a better connection.",
          offline: "You're offline. Connect to the internet to check.", unavailable: "Updates can't be checked in this browser window." }[r]);
        refresh();
      }) }, icon('repeat'), 'Check for updates'),
    el('p', { class: 'muted small', text: 'Checking only downloads the app\'s own code from its website. Nothing of yours is sent, and a new version waits until you tap Update.' }));
}

function storageSection() {
  const info = el('p', { class: 'muted small', text: 'Checking storage…' });
  (async () => {
    try {
      const est = await navigator.storage?.estimate?.();
      const used = est ? `${Math.max(1, Math.round(est.usage / 1024))} KB used` : '';
      const safe = await storageProtected();
      info.textContent = `${used}${used ? ' · ' : ''}${safe ? 'Protected from Chrome\'s automatic clean-up' : 'Not protected from Chrome\'s automatic clean-up yet (installing the app usually fixes this). Keep backups!'}`;
    } catch { info.textContent = ''; }
  })();
  return section('Privacy & storage',
    el('p', { class: 'privacy-note' }, icon('lock', 16), 'Your data is stored only in Chrome on this phone. This app has no server and is blocked from contacting any website.'),
    info,
    el('p', { class: 'muted small', text: 'Clearing Chrome\'s data for this site, or uninstalling the app, erases everything here. A backup lets you get it back.' }),
    el('button', { class: 'btn btn-wide btn-danger', onclick: once(async () => {
      const ok = await confirmSheet({ title: 'Delete all data?', message: 'This permanently erases every transaction, account, category, rule and setting from this phone. It cannot be undone.', confirmLabel: 'Delete everything', danger: true });
      if (!ok) return;
      try {
        await eraseEverything();
        location.reload();
      } catch (e) {
        toast(e.message || 'Could not delete. Close other tabs of this app and try again.', { error: true });
      }
    }) }, icon('trash'), 'Delete all data'));
}

