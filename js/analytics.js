// analytics.js — The numbers behind the Overview screen: what came in, what
// you spent, what you put into savings, spending by category, a week's
// summary and month-by-month totals.
//
// These are "pure" functions: they only read the transactions passed in and
// return numbers, so they're easy to test. Money is added up in whole cents
// (1234 means $12.34), so totals never drift by a cent.
//
// Most functions take a "view", which says how to read each transaction:
//   view = {
//     cats:     Map of category ID -> category (its kind: spend, income, saving, transfer)
//     accounts: Map of account ID -> account (its type: chequing, savings, credit)
//     pairs:    Map of transaction ID -> the other side of a transfer (from derive.js)
//     inView:   function(accountId) -> true if that account is picked in the filter
//   }

import { cents, addDays, monthStartOffset, endOfMonth } from './util.js';

/* ------------------------------------------------------------------
   What one transaction adds to the totals:
     spent    — purchases (refunds lower it)
     cameIn   — income into chequing or a card (pay, e-Transfers to you…)
     saved    — money put into savings (taking money back out lowers it)
     interest — income inside a savings account; it stays in savings, so it's
                shown in the Savings section and not in "Came in"
   Transfers between your own accounts add nothing (returns null).
   ------------------------------------------------------------------ */
const kindOf = (t, view) => (view.cats.get(t.category) || view.cats.get('other'))?.kind || 'spend';
const typeOf = (t, view) => view.accounts.get(t.account)?.type || 'chequing';
// How much a "Savings" transaction adds to Saved: money into a savings account
// is +, and money out of chequing into savings is + as well (it's negative there)
const savedBy = (t, view) => (typeOf(t, view) === 'savings' ? cents(t.amount) : -cents(t.amount));

export function flow(t, view) {
  const kind = kindOf(t, view);
  const type = typeOf(t, view);
  const c = cents(t.amount);
  if (kind === 'spend') return { key: 'spent', c: -c };
  if (kind === 'income') return { key: type === 'savings' ? 'interest' : 'cameIn', c };
  const other = view.pairs.get(t.id); // the other side, if this is a transfer between your accounts
  if (kind === 'saving') {
    // Safety net: if both sides of one move are marked Savings (e.g. both picked
    // by hand), count it once, on the chequing side
    if (type === 'savings' && other && kindOf(other, view) === 'saving' && typeOf(other, view) !== 'savings' && view.inView(other.account)) return null;
    return { key: 'saved', c: savedBy(t, view) };
  }
  // A move into savings is counted on the side marked Savings. If that side is
  // left out by the account filter, count it on this side instead.
  if (kind === 'transfer' && other && kindOf(other, view) === 'saving' && !view.inView(other.account)) {
    return { key: 'saved', c: savedBy(other, view) };
  }
  return null;
}

// Totals for a list of transactions. "left" is Came in − Spent − Saved.
export function totals(list, view) {
  const out = { spent: 0, cameIn: 0, saved: 0, interest: 0 };
  for (const t of list) {
    const f = flow(t, view);
    if (f) out[f.key] += f.c;
  }
  out.left = out.cameIn - out.spent - out.saved;
  return out;
}

export const between = (list, from, to) => list.filter((t) => t.date >= from && t.date <= to);

// Spending per category (after refunds), biggest first. share = part of the
// spending (0–1). Categories where refunds outweigh purchases are listed
// separately in "refunds" (negative amounts), and "net" is the same number as
// Spent in totals(), so the two always agree.
export function byCategory(list, view) {
  const sums = new Map();
  for (const t of list) {
    const f = flow(t, view);
    if (f && f.key === 'spent') sums.set(t.category, (sums.get(t.category) || 0) + f.c);
  }
  const all = [...sums].map(([id, c]) => ({ id, c }));
  const rows = all.filter((r) => r.c > 0).sort((a, b) => b.c - a.c);
  const refunds = all.filter((r) => r.c < 0).sort((a, b) => a.c - b.c);
  const total = rows.reduce((s, r) => s + r.c, 0);
  for (const r of rows) r.share = total ? r.c / total : 0;
  return { rows, refunds, total, net: total + refunds.reduce((s, r) => s + r.c, 0) };
}

// Purchases only (not refunds or income), biggest first
export function biggestPurchases(list, view, n = 3) {
  return list.filter((t) => t.amount < 0 && flow(t, view)?.key === 'spent')
    .sort((a, b) => a.amount - b.amount || (a.date < b.date ? 1 : -1))
    .slice(0, n);
}

/* ------------------------------------------------------------------
   One week, Sunday to Saturday, compared with the week before
   ------------------------------------------------------------------ */
export function weekSummary(list, view, from) {
  const to = addDays(from, 6);
  const week = between(list, from, to);
  const prev = between(list, addDays(from, -7), addDays(from, -1));
  return {
    from, to,
    count: week.length,
    spent: totals(week, view).spent,
    prevSpent: totals(prev, view).spent,
    prevCount: prev.length,
    top: byCategory(week, view).rows.slice(0, 3),
    biggest: biggestPurchases(week, view, 3),
  };
}

/* ------------------------------------------------------------------
   Month by month: up to n months ending with the month of endISO.
   Months before your first transaction are left out.
   Each row: { month: 'YYYY-MM-01', spent, cameIn, saved, interest, left, count }
   ------------------------------------------------------------------ */
export function monthly(list, view, endISO, n = 12) {
  const rows = [];
  for (let i = n - 1; i >= 0; i--) {
    rows.push({ month: monthStartOffset(endISO, -i), spent: 0, cameIn: 0, saved: 0, interest: 0, count: 0 });
  }
  const index = new Map(rows.map((r, i) => [r.month.slice(0, 7), i]));
  for (const t of list) {
    const i = index.get(t.date.slice(0, 7));
    if (i == null) continue;
    rows[i].count++;
    const f = flow(t, view);
    if (f) rows[i][f.key] += f.c;
  }
  for (const r of rows) r.left = r.cameIn - r.spent - r.saved;
  const first = rows.findIndex((r) => r.count > 0);
  return first < 0 ? rows.slice(-1) : rows.slice(first);
}

// The newest transaction date in a list (or null)
export function latestDate(list) {
  let d = null;
  for (const t of list) if (!d || t.date > d) d = t.date;
  return d;
}

/* ------------------------------------------------------------------
   An account's balance and the date it's from.
   OFX files include the balance the bank reported. For a CSV-only bank
   account we use the balance column of its newest transaction. Card CSVs
   are skipped, because banks don't agree on the sign of a card balance.
   ------------------------------------------------------------------ */
export function balanceOf(a, txns) {
  if (a.balance && a.balance.amount != null && a.balance.date) return { amount: a.balance.amount, date: a.balance.date };
  if (a.type === 'credit') return null;
  let best = null;
  for (const t of txns) {
    if (t.account !== a.id || t.balance == null) continue;
    if (!best || t.date > best.date || (t.date === best.date && (t.line || 0) > (best.line || 0))) best = t;
  }
  return best ? { amount: best.balance, date: best.date } : null;
}

/* ------------------------------------------------------------------
   Budgets for one calendar month (no rollover).
     budgets: { categoryId: limit in cents }   goal: savings goal in cents (or null)
   Each budget: { id, limit, spent, left, share (0–1+), state }
     state: 'ok', 'near' (80% or more used) or 'over' (more than the limit)
   Spending is after refunds, the same as everywhere else. Only "spend"
   categories can have a budget (not Income, Savings or Transfer).
   The savings goal: { goal, saved, share, reached }
   ------------------------------------------------------------------ */
export const NEAR = 0.8;

// Whole percent of part / whole (both in cents), e.g. 2900 of 10000 -> 29.
// Worked out with whole numbers only, so there's no rounding drift
// (0.29 * 100 is 28.999… in computer maths). Below the whole it rounds
// down, above it rounds up, so "100%" only ever means exactly the limit.
export function percentUsed(part, whole) {
  if (!(whole > 0)) return 0;
  const p = Math.max(0, Math.round(part)) * 100;
  const w = Math.round(whole);
  const down = (p - (p % w)) / w;
  return p > w * 100 && p % w ? down + 1 : down;
}

export function budgetMonth(list, view, monthISO, budgets, goal) {
  const month = between(list, monthISO, endOfMonth(monthISO));
  const { rows, refunds } = byCategory(month, view);
  const spentBy = new Map([...rows, ...refunds].map((r) => [r.id, r.c]));
  const items = Object.entries(budgets || {})
    .filter(([id, limit]) => limit > 0 && view.cats.get(id)?.kind === 'spend')
    .map(([id, limit]) => {
      const spent = spentBy.get(id) || 0;
      const share = Math.max(0, spent) / limit;
      return { id, limit, spent, left: limit - spent, share, state: spent > limit ? 'over' : share >= NEAR ? 'near' : 'ok' };
    })
    .sort((a, b) => b.share - a.share); // the most used first
  let savings = null;
  if (goal > 0) {
    const saved = totals(month, view).saved;
    savings = { goal, saved, share: Math.max(0, saved) / goal, reached: saved >= goal };
  }
  return { items, savings };
}

// What each category usually costs a month (after refunds), from the last n
// full months that have transactions. Helps pick sensible budgets.
// Returns { categories: Map of category ID -> cents, saved: cents a month }
export function monthlyAverages(list, view, todayISO, n = 3) {
  const sums = new Map();
  let saved = 0;
  let months = 0;
  for (let i = 1; i <= 12 && months < n; i++) {
    const m = monthStartOffset(todayISO, -i);
    const month = between(list, m, endOfMonth(m));
    if (!month.length) continue;
    months++;
    const { rows, refunds } = byCategory(month, view);
    for (const r of [...rows, ...refunds]) sums.set(r.id, (sums.get(r.id) || 0) + r.c);
    saved += totals(month, view).saved;
  }
  const categories = new Map();
  for (const [id, c] of sums) if (c > 0) categories.set(id, Math.round(c / months));
  return { categories, saved: months && saved > 0 ? Math.round(saved / months) : 0 };
}
