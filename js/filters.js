// filters.js — The date-range and account filters at the top of the
// Overview and Transactions screens. Both screens share them, and they're
// saved on the phone, so the app remembers your choice next time.

import { el, icon, resolveRange, rangeLabel, RANGE_PRESETS, DEFAULT_RANGE } from './util.js';
import { store, acctById, setSetting } from './store.js';
import { openSheet, closeSheet, toast, optionList, field, typeLabel } from './ui.js';

/* ---------------- Date range ---------------- */
export const currentRange = () => resolveRange(store.settings.range || DEFAULT_RANGE);
export const rangeIsDefault = () => !store.settings.range || store.settings.range.preset === DEFAULT_RANGE.preset;

/* ---------------- Accounts ----------------
   Saved as a list of account IDs. No list means "All accounts", which also
   includes any account you add later. */

// The accounts you picked, as a Set of IDs, or null for all of them
export function pickedAccounts() {
  const ids = (store.settings.accounts || []).filter((id) => acctById(id)); // deleted accounts drop out
  return ids.length && ids.length < store.accounts.length ? new Set(ids) : null;
}

// A quick yes/no test: is this account in the filter?
export function accountTest() {
  const picked = pickedAccounts();
  return picked ? (id) => picked.has(id) : () => true;
}

export function accountsLabel() {
  const picked = pickedAccounts();
  if (!picked) return 'All accounts';
  if (picked.size === 1) return acctById([...picked][0]).name;
  return `${picked.size} accounts`;
}

// Everything analytics.js needs to read transactions the way the filter shows them
export function makeView() {
  return {
    cats: new Map(store.categories.map((c) => [c.id, c])),
    accounts: new Map(store.accounts.map((a) => [a.id, a])),
    pairs: store.pairs,
    inView: accountTest(),
  };
}

/* ---------------- Chips (the rounded filter buttons) ---------------- */
// A chip ending in ✕ removes that filter when tapped, so it has no ⌄ arrow
export function chip(ic, label, onclick, active) {
  return el('button', { class: 'chip' + (active ? ' active' : ''), onclick }, ic, el('span', { text: label }), label.endsWith('\u2715') ? null : icon('down', 16));
}
export const rangeChip = (onChange) => chip(icon('calendar', 18), rangeLabel(store.settings.range), () => openRangeSheet(onChange), !rangeIsDefault());
export const accountChip = (onChange) => chip(icon('bank', 18), accountsLabel(), () => openAccountSheet(onChange), !!pickedAccounts());

/* ---------------- Sheets ---------------- */
export function openRangeSheet(onChange) {
  const r = store.settings.range || DEFAULT_RANGE;
  const fromIn = el('input', { type: 'date', class: 'input', value: r.from || '' });
  const toIn = el('input', { type: 'date', class: 'input', value: r.to || '' });
  const apply = async (range) => { await setSetting('range', range); await closeSheet(); onChange(); };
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

// Pick one or more accounts. Each tap updates the screen behind straight away.
export function openAccountSheet(onChange) {
  const sheet = openSheet('Accounts', el('div'));
  const save = async (ids) => {
    // Ticking every account is the same as "All accounts"
    await setSetting('accounts', ids && ids.length < store.accounts.length ? ids : null);
    draw();
    onChange();
  };
  const toggle = (id, on) => {
    const picked = new Set(pickedAccounts() || store.accounts.map((a) => a.id));
    if (on) picked.add(id); else picked.delete(id);
    if (!picked.size) { toast('Pick at least one account'); draw(); return; }
    save(store.accounts.map((a) => a.id).filter((x) => picked.has(x)));
  };
  const draw = () => {
    const picked = pickedAccounts();
    sheet.setBody(el('div', {},
      el('p', { class: 'sheet-text', text: 'Tick the accounts to include. The Overview and Transactions screens both use this.' }),
      el('div', { class: 'option-list' },
        el('button', { class: 'option' + (picked ? '' : ' on'), onclick: () => save(null) },
          el('span', { class: 'option-text', text: 'All accounts' }), picked ? null : icon('check')),
        store.accounts.map((a) => el('label', { class: 'option check-option' },
          el('input', { type: 'checkbox', checked: !picked || picked.has(a.id), onchange: (e) => toggle(a.id, e.target.checked) }),
          el('span', { class: 'option-text' }, el('span', { text: a.name }), el('span', { class: 'option-sub', text: typeLabel(a.type) }))))),
      el('button', { class: 'btn btn-primary btn-wide', onclick: () => closeSheet() }, 'Done')));
  };
  draw();
}
