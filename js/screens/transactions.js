// screens/transactions.js — The transaction list: search, filters, the
// "needs sorting" shortcut, and fixing a transaction's category (with an
// offer to turn your fix into a rule).

import { el, icon, money, moneySigned, cents, fmtDate, resolveRange, rangeLabel, RANGE_PRESETS, DEFAULT_RANGE, normText, keywordMatches, suggestKeyword } from '../util.js';
import { parseAmount } from '../parse.js';
import { store, catById, acctById, saveTxn, recompute, setSetting, saveRule, newId } from '../store.js';
import { openSheet, closeSheet, toast, bubble, optionList, categoryGrid, segmented, field, once } from '../ui.js';
import { go } from '../nav.js';
import { openRecurringReview, pendingRecurring } from './recurring.js';

// Filters that stay while the app is open (the date range is saved and shared with other screens)
const f = { search: '', account: 'all', category: 'all', needsSorting: false, direction: 'all', min: '', max: '' };
const PAGE = 150;
let shown = PAGE;
let listHost, chipsHost;

export function setFilters(changes) { Object.assign(f, changes); shown = PAGE; }

export function render(root) {
  root.replaceChildren();
  if (!store.txns.length) {
    root.append(el('div', { class: 'empty' },
      el('div', { class: 'empty-emoji', text: '🧾' }),
      el('h2', { text: 'No transactions yet' }),
      el('p', { text: 'Import your TD statements to get started. They are read on this phone and never uploaded.' }),
      el('button', { class: 'btn btn-primary btn-big', onclick: () => go('import') }, icon('upload'), 'Import statements')));
    return;
  }
  // A filter that points at a deleted account or category is reset
  if (f.account !== 'all' && !acctById(f.account)) f.account = 'all';
  if (f.category !== 'all' && !store.categories.some((c) => c.id === f.category)) f.category = 'all';

  const clearBtn = el('button', { class: 'search-clear', 'aria-label': 'Clear search', hidden: !f.search,
    onclick: () => { search.value = ''; f.search = ''; clearBtn.hidden = true; shown = PAGE; drawList(); search.focus(); } }, icon('close', 20));
  const search = el('input', {
    type: 'search', class: 'search-input', placeholder: 'Search descriptions', value: f.search,
    'aria-label': 'Search transactions', enterkeyhint: 'search',
    oninput: (e) => { f.search = e.target.value; clearBtn.hidden = !f.search; shown = PAGE; drawList(); },
  });
  chipsHost = el('div', { class: 'chips', role: 'toolbar', 'aria-label': 'Filters' });
  listHost = el('div');
  root.append(
    el('div', { class: 'sticky-tools' }, el('div', { class: 'search' }, icon('search', 20), search, clearBtn), chipsHost),
    listHost);
  drawList();
}

/* ---------------- Filtering ---------------- */
function filtered() {
  const { from, to } = resolveRange(store.settings.range || DEFAULT_RANGE);
  const q = f.search.trim().toUpperCase();
  const min = parseAmount(f.min);
  const max = parseAmount(f.max);
  return store.txns.filter((t) =>
    t.date >= from && t.date <= to &&
    (f.account === 'all' || t.account === f.account) &&
    (f.category === 'all' || t.category === f.category) &&
    (!f.needsSorting || (t.category === 'other' && t.categorySource !== 'manual')) &&
    (f.direction === 'all' || (f.direction === 'out' ? t.amount < 0 : t.amount > 0)) &&
    (min == null || Math.abs(t.amount) >= Math.abs(min)) &&
    (max == null || Math.abs(t.amount) <= Math.abs(max)) &&
    (!q || t.desc.toUpperCase().includes(q) || (t.memo || '').toUpperCase().includes(q) || catById(t.category).name.toUpperCase().includes(q)))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.line || 0) - (a.line || 0)));
}

function anyFilter() {
  return f.account !== 'all' || f.category !== 'all' || f.needsSorting || f.direction !== 'all' || f.min !== '' || f.max !== '';
}

/* ---------------- Drawing ---------------- */
function drawChips() {
  const acct = f.account === 'all' ? 'All accounts' : acctById(f.account)?.name || 'Account';
  const cat = f.category === 'all' ? 'All categories' : catById(f.category).name;
  const amt = f.direction === 'all' && f.min === '' && f.max === '' ? 'Any amount'
    : [f.direction === 'out' ? 'Money out' : f.direction === 'in' ? 'Money in' : '', f.min !== '' ? `≥ $${f.min}` : '', f.max !== '' ? `≤ $${f.max}` : ''].filter(Boolean).join(' ');
  chipsHost.replaceChildren(
    chip(icon('calendar', 18), rangeLabel(store.settings.range), openRangeSheet, store.settings.range && store.settings.range.preset !== DEFAULT_RANGE.preset),
    chip(icon('bank', 18), acct, openAccountSheet, f.account !== 'all'),
    f.needsSorting
      ? chip(null, 'Needs sorting ✕', () => { f.needsSorting = false; drawList(); }, true)
      : chip(icon('tag', 18), cat, openCategorySheet, f.category !== 'all'),
    chip(icon('dollar', 18), amt, openAmountSheet, amt !== 'Any amount'),
    anyFilter() ? el('button', { class: 'chip chip-clear', onclick: () => { setFilters({ account: 'all', category: 'all', needsSorting: false, direction: 'all', min: '', max: '' }); drawList(); } }, 'Clear') : null);
}

function chip(ic, label, onclick, active) {
  return el('button', { class: 'chip' + (active ? ' active' : ''), onclick }, ic, el('span', { text: label }), icon('down', 16));
}

function drawList() {
  drawChips();
  const list = filtered();
  const { from, to } = resolveRange(store.settings.range || DEFAULT_RANGE);
  const inRange = store.txns.filter((t) => t.date >= from && t.date <= to);
  const unsorted = inRange.filter((t) => t.category === 'other' && t.categorySource !== 'manual').length;
  const recurringToReview = pendingRecurring().length;

  // Totals are added up in whole cents so they never drift
  let spentC = 0, earnedC = 0;
  const daySpentC = new Map();
  for (const t of list) {
    const kind = catById(t.category).kind;
    if (kind === 'spend') {
      spentC -= cents(t.amount); // refunds lower spending
      daySpentC.set(t.date, (daySpentC.get(t.date) || 0) - cents(t.amount));
    } else if (kind === 'income') earnedC += cents(t.amount);
  }
  const spent = spentC / 100, earned = earnedC / 100, net = (earnedC - spentC) / 100;

  const parts = [];
  if (unsorted && !f.needsSorting) {
    parts.push(el('button', { class: 'card notice notice-sort', onclick: () => { setFilters({ needsSorting: true, category: 'all' }); drawList(); window.scrollTo(0, 0); } },
      el('span', { class: 'notice-emoji', text: '🧩' }),
      el('span', { class: 'notice-text' }, el('strong', { text: `${unsorted} need${unsorted === 1 ? 's' : ''} sorting` }),
        el('span', { text: "The app couldn't tell what these were. Tap to sort them." })),
      icon('right', 18)));
  }
  if (f.needsSorting) {
    parts.push(el('p', { class: 'hint-line', text: 'Tap a transaction and pick its category. The app will offer to remember it for next time.' }));
  }
  if (recurringToReview) {
    parts.push(el('button', { class: 'card notice notice-recur', onclick: () => openRecurringReview(drawList) },
      el('span', { class: 'notice-emoji', text: '🔁' }),
      el('span', { class: 'notice-text' }, el('strong', { text: `${recurringToReview} repeating charge${recurringToReview === 1 ? '' : 's'} found` }),
        el('span', { text: 'Review them and tag subscriptions.' })),
      icon('right', 18)));
  }

  parts.push(el('div', { class: 'summary' },
    el('div', { class: 'stat stat-out' }, el('span', { class: 'stat-label', text: 'Spent' }), el('span', { class: 'stat-value', text: money(spent) })),
    el('div', { class: 'stat stat-in' }, el('span', { class: 'stat-label', text: 'Came in' }), el('span', { class: 'stat-value', text: money(earned) }))),
    el('p', { class: 'count-line', text: `${list.length} transaction${list.length === 1 ? '' : 's'}${spentC && earnedC ? ` · Net ${moneySigned(net)}` : ''} · transfers not in totals` }));

  if (!list.length) {
    parts.push(el('div', { class: 'empty small' }, el('p', { text: 'Nothing matches these filters.' }),
      el('button', { class: 'btn', onclick: () => { setFilters({ search: '', account: 'all', category: 'all', needsSorting: false, direction: 'all', min: '', max: '' }); setSetting('range', { preset: 'all' }); render(document.getElementById('view')); } }, 'Show everything')));
  } else {
    const groups = el('div', { class: 'tx-list card flush' });
    let lastDate = null;
    for (const t of list.slice(0, shown)) {
      if (t.date !== lastDate) {
        const day = (daySpentC.get(t.date) || 0) / 100;
        groups.append(el('div', { class: 'date-head' }, el('span', { text: fmtDate(t.date) }),
          day > 0 ? el('span', { class: 'day-total', text: `${money(day)} spent` })
            : day < 0 ? el('span', { class: 'day-total', text: `${money(-day)} refunded` }) : null));
        lastDate = t.date;
      }
      groups.append(txRow(t));
    }
    parts.push(groups);
    if (list.length > shown) {
      parts.push(el('button', { class: 'btn btn-wide', onclick: () => { shown += PAGE; drawList(); } }, `Show more (${list.length - shown} left)`));
    }
  }
  listHost.replaceChildren(...parts);
}

function txRow(t) {
  const c = catById(t.category);
  const a = acctById(t.account);
  return el('button', { class: 'tx-row', onclick: () => openTxn(t) },
    bubble(c),
    el('span', { class: 'tx-main' },
      el('span', { class: 'tx-desc', text: t.desc }),
      el('span', { class: 'tx-meta' },
        el('span', { class: 'tx-cat', text: c.name }),
        el('span', { class: 'sep', text: '·' }),
        el('span', { class: 'tx-acct', text: a ? a.name : 'Unknown account' }),
        t.recurring ? el('span', { class: 'badge' }, icon('repeat', 13), 'Repeats') : null)),
    el('span', { class: 'tx-amt' + (t.amount > 0 ? ' pos' : '') + (c.kind === 'transfer' ? ' muted' : ''), text: moneySigned(t.amount) }));
}

/* ---------------- One transaction ---------------- */
const isUnsorted = (o) => o.category === 'other' && o.categorySource !== 'manual';

function openTxn(first) {
  let t = first;
  const sorting = f.needsSorting; // in "Needs sorting", go straight on to the next one
  const skipped = new Set();
  let busy = false;
  const sheet = openSheet('Transaction', el('div'));

  const nextUnsorted = () => filtered().find((o) => o !== t && isUnsorted(o) && !skipped.has(o.id));
  // Go on to the next one, or close. "done" is the message for what just happened.
  const finish = async (done) => {
    const next = sorting ? nextUnsorted() : null;
    if (next) { t = next; drawDetail(); if (done) toast(done); return; }
    await closeSheet();
    const end = !sorting ? '' : skipped.size ? `${skipped.size} skipped for now` : 'All sorted';
    const msg = [done, end].filter(Boolean).join(' · ');
    if (msg) toast(msg);
  };

  const drawDetail = () => {
    const c = catById(t.category);
    const a = acctById(t.account);
    const how = { manual: 'You chose this category', rule: 'Sorted by one of your rules', starter: 'Sorted by a starter rule',
      transfer: 'Looks like a transfer or card payment', pair: 'Matches a transfer in another of your accounts', default: "The app couldn't tell — please pick one" }[t.categorySource];
    const left = sorting ? filtered().filter((o) => isUnsorted(o) && !skipped.has(o.id)).length : 0;
    sheet.setTitle(sorting ? `Needs sorting · ${left} left` : 'Transaction');
    sheet.setBody(el('div', {},
      el('div', { class: 'tx-detail' },
        bubble(c, 'large'),
        el('div', { class: 'big-amt' + (t.amount > 0 ? ' pos' : '') + (c.kind === 'transfer' ? ' muted' : ''), text: moneySigned(t.amount) }),
        el('div', { class: 'detail-desc', text: t.desc }),
        t.memo ? el('span', { class: 'memo-tag', text: t.memo }) : null,
        el('div', { class: 'muted', text: `${fmtDate(t.date)} · ${a ? a.name : 'Unknown account'}` }),
        t.recurring ? el('div', { class: 'badge big' }, icon('repeat', 14), 'Repeating charge') : null,
        el('div', { class: 'muted small', text: how }),
        c.kind === 'transfer' ? el('div', { class: 'muted small', text: 'Transfers are left out of spending and income.' }) : null),
      el('h3', { class: 'section-label', text: 'Category' }),
      categoryGrid(t.category, (catId) => pick(catId)),
      sorting ? el('button', { class: 'btn btn-wide btn-ghost', onclick: () => { skipped.add(t.id); finish(); } }, 'Skip for now') : null));
  };

  const pick = async (catId) => {
    if (busy) return;
    if (catId === t.category && t.categorySource === 'manual') { finish(); return; }
    const confirmingOther = catId === 'other' && t.category === 'other'; // "yes, it really is Other"
    busy = true;
    try {
      t.category = catId;
      t.categorySource = 'manual'; // also confirms "Other", so it leaves "Needs sorting"
      await saveTxn(t);
      await recompute();
      drawList();
      if (confirmingOther) await finish('Kept in Other');
      else drawRulePrompt(catId);
    } finally { busy = false; }
  };

  // After a fix: offer to make a rule so it's right next time too
  const drawRulePrompt = (catId) => {
    const c = catById(catId);
    const incomeOnly = c.kind === 'income'; // income rules only apply to money coming in
    const kwInput = el('input', { class: 'input', value: suggestKeyword(t.desc), autocapitalize: 'characters', 'aria-label': 'Keyword' });
    const countLine = el('p', { class: 'muted small' });
    const matches = () => {
      const kw = normText(kwInput.value);
      return store.txns.filter((o) => o !== t && o.categorySource !== 'manual' && o.category !== catId &&
        (!incomeOnly || o.amount > 0) && keywordMatches(normText(o.memo ? `${o.desc} ${o.memo}` : o.desc), kw));
    };
    const updateCount = () => {
      const n = normText(kwInput.value) ? matches().length : 0;
      countLine.textContent = normText(kwInput.value)
        ? (n ? `This will also move ${n} other transaction${n === 1 ? '' : 's'} to ${c.name}.` : 'No other transactions match yet — it will apply to future imports.')
        : 'Type a word from the description.';
    };
    kwInput.addEventListener('input', updateCount);
    updateCount();
    sheet.setTitle('Saved');
    sheet.setBody(el('div', {},
      el('div', { class: 'done-line' }, bubble(c, 'small'), el('span', { text: `Moved to ${c.name}` })),
      el('h3', { class: 'section-label', text: `Always put matching transactions in ${c.name}?` }),
      field('Descriptions containing', kwInput, 'Matches the start of a word, e.g. "SAFEWAY" matches "SAFEWAY #4512".'),
      countLine,
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn', onclick: () => finish() }, sorting ? 'Just this one · next' : 'Just this one'),
        el('button', { class: 'btn btn-primary', onclick: once(async () => {
          const keyword = kwInput.value.trim();
          if (!normText(keyword)) { kwInput.focus(); return; }
          const rule = { id: newId('u:'), keyword: keyword.toUpperCase(), category: catId, sign: incomeOnly ? 'in' : 'any', starter: false, createdAt: Date.now() };
          const changed = await saveRule(rule);
          drawList();
          await finish(changed ? `Rule saved · ${changed} more sorted` : 'Rule saved');
        }) }, 'Create rule'))));
  };
  drawDetail();
}

/* ---------------- Filter sheets ---------------- */
function openRangeSheet() {
  const r = store.settings.range || DEFAULT_RANGE;
  const fromIn = el('input', { type: 'date', class: 'input', value: r.from || '' });
  const toIn = el('input', { type: 'date', class: 'input', value: r.to || '' });
  const apply = async (range) => { await setSetting('range', range); shown = PAGE; await closeSheet(); drawList(); };
  openSheet('Date range', el('div', {},
    optionList(RANGE_PRESETS.filter((p) => p.id !== 'custom').map((p) => ({ value: p.id, label: p.label })), r.preset, (id) => apply({ preset: id })),
    el('h3', { class: 'section-label', text: 'Custom range' }),
    el('div', { class: 'two-col' }, field('From', fromIn), field('To', toIn)),
    el('button', { class: 'btn btn-primary btn-wide', onclick: () => {
      if (!fromIn.value || !toIn.value) { toast('Pick both dates'); return; }
      const [a, b] = [fromIn.value, toIn.value].sort();
      apply({ preset: 'custom', from: a, to: b });
    } }, 'Use custom range')));
}

function openAccountSheet() {
  openSheet('Account', optionList(
    [{ value: 'all', label: 'All accounts' }, ...store.accounts.map((a) => ({ value: a.id, label: a.name }))],
    f.account, async (id) => { f.account = id; shown = PAGE; await closeSheet(); drawList(); }));
}

function openCategorySheet() {
  openSheet('Category', optionList(
    [{ value: 'all', label: 'All categories' }, ...store.categories.map((c) => ({ value: c.id, label: c.name, lead: bubble(c, 'small') }))],
    f.category, async (id) => { f.category = id; shown = PAGE; await closeSheet(); drawList(); }));
}

function openAmountSheet() {
  let dir = f.direction;
  const minIn = el('input', { class: 'input', inputmode: 'decimal', placeholder: '0.00', value: f.min });
  const maxIn = el('input', { class: 'input', inputmode: 'decimal', placeholder: 'No limit', value: f.max });
  openSheet('Amount', el('div', {},
    segmented([{ value: 'all', label: 'Both' }, { value: 'out', label: 'Money out' }, { value: 'in', label: 'Money in' }], dir, (v) => { dir = v; }),
    el('div', { class: 'two-col' }, field('At least $', minIn), field('At most $', maxIn)),
    el('div', { class: 'btn-row' },
      el('button', { class: 'btn', onclick: once(async () => { Object.assign(f, { direction: 'all', min: '', max: '' }); await closeSheet(); drawList(); }) }, 'Reset'),
      el('button', { class: 'btn btn-primary', onclick: once(async () => {
        Object.assign(f, { direction: dir, min: minIn.value.trim(), max: maxIn.value.trim() });
        shown = PAGE; await closeSheet(); drawList();
      }) }, 'Apply'))));
}
