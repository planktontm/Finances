// store.js — Keeps your data in memory while the app is open, and saves
// every change to the on-phone database (db.js).

import * as db from './db.js';
import { DEFAULT_CATEGORIES, starterRules, makeMatcher } from './categories.js';
import { refreshDerived } from './derive.js';

export const store = {
  accounts: [],
  categories: [],
  rules: [],
  txns: [],
  settings: {},
  recurring: [], // repeating charges found (recalculated, not saved)
  pairs: new Map(), // transfers matched across accounts: ID -> the other side (recalculated, not saved)
};

export async function loadAll() {
  await db.open();
  store.settings = Object.fromEntries((await db.getAll('settings')).map((s) => [s.key, s.value]));

  // First time the app opens: add the starting categories and rules
  if (!store.settings.seeded) {
    await db.putMany('categories', DEFAULT_CATEGORIES.map((c, i) => ({ ...c, order: i })));
    await db.putMany('rules', starterRules());
    await setSetting('seeded', true);
  }

  store.accounts = (await db.getAll('accounts')).sort((a, b) => a.order - b.order);
  store.categories = (await db.getAll('categories')).sort((a, b) => a.order - b.order);
  // Stage 2 added a "Savings" category. Phones set up earlier get it here,
  // placed just before "Transfer".
  if (!store.categories.some((c) => c.id === 'savings')) {
    const savings = DEFAULT_CATEGORIES.find((c) => c.id === 'savings');
    const transfer = store.categories.find((c) => c.id === 'transfer');
    await saveCategory({ ...savings, order: transfer ? transfer.order - 0.5 : undefined });
  }
  store.rules = await db.getAll('rules');
  store.txns = await db.getAll('transactions');
  await recompute();
}

// Everything the categorising code needs, in quick-lookup form
export function context() {
  const cats = new Map(store.categories.map((c) => [c.id, c]));
  return {
    cats,
    accounts: new Map(store.accounts.map((a) => [a.id, a])),
    matcher: makeMatcher(store.rules, new Set(cats.keys())),
  };
}

// Re-apply rules, transfer pairing and repeat detection; save what changed.
export async function recompute() {
  const { changed, recurring, pairs } = refreshDerived(store.txns, context());
  store.recurring = recurring;
  store.pairs = pairs;
  if (changed.length) await db.putMany('transactions', changed);
  return changed.length;
}

export async function setSetting(key, value) {
  store.settings[key] = value;
  await db.put('settings', { key, value });
}

export const catById = (id) => store.categories.find((c) => c.id === id) || store.categories.find((c) => c.id === 'other');
export const acctById = (id) => store.accounts.find((a) => a.id === id);
// The OFX accounts (kind + last 4 digits) linked to an app account. A list,
// because a replacement card has new last 4 digits but belongs to the same account.
export const ofxLinksOf = (a) => a.ofxLinks || (a.ofx ? [a.ofx] : []);
export const sameLink = (x, y) => x.kind === y.kind && x.last4 === y.last4;

export const newId = (prefix) => `${prefix}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/* ---------- Saving changes ---------- */

export async function saveTxn(t) {
  await db.put('transactions', t);
}

export async function addTxns(list) {
  const have = new Set(store.txns.map((t) => t.id));
  const fresh = list.filter((t) => !have.has(t.id)); // never add the same transaction twice
  await db.putMany('transactions', fresh);
  store.txns.push(...fresh);
  return fresh.length;
}

export async function saveAccount(a) {
  if (a.order == null) a.order = store.accounts.length ? Math.max(...store.accounts.map((x) => x.order)) + 1 : 0;
  await db.put('accounts', a);
  if (!store.accounts.includes(a)) store.accounts.push(a);
}

export async function deleteAccount(a) {
  const ids = store.txns.filter((t) => t.account === a.id).map((t) => t.id);
  await db.removeMany('transactions', ids);
  await db.remove('accounts', a.id);
  store.txns = store.txns.filter((t) => t.account !== a.id);
  store.accounts = store.accounts.filter((x) => x !== a);
  await recompute();
}

export async function saveCategory(c) {
  if (c.order == null || Number.isNaN(c.order)) c.order = Math.max(...store.categories.map((x) => x.order)) + 1;
  await db.put('categories', c);
  if (!store.categories.includes(c)) store.categories.push(c);
  store.categories.sort((a, b) => a.order - b.order);
}

export async function deleteCategory(c) {
  // Its transactions go back to automatic sorting; its rules are removed
  const moved = store.txns.filter((t) => t.category === c.id);
  for (const t of moved) { t.category = 'other'; t.categorySource = 'default'; }
  await db.putMany('transactions', moved);
  const rules = store.rules.filter((r) => r.category === c.id);
  await db.removeMany('rules', rules.map((r) => r.id));
  store.rules = store.rules.filter((r) => r.category !== c.id);
  await db.remove('categories', c.id);
  store.categories = store.categories.filter((x) => x !== c);
  // ...and its monthly budget
  if (store.settings.budgets?.[c.id]) {
    const { [c.id]: _gone, ...rest } = store.settings.budgets;
    await setSetting('budgets', rest);
  }
  await recompute();
}

export async function saveRule(r) {
  await db.put('rules', r);
  if (!store.rules.includes(r)) store.rules.push(r);
  return recompute();
}

export async function deleteRule(r) {
  await db.remove('rules', r.id);
  store.rules = store.rules.filter((x) => x !== r);
  return recompute();
}

export async function eraseEverything() {
  await db.deleteEverything();
}
