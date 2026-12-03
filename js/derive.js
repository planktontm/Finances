// derive.js — Work that's re-done over all your transactions whenever
// something changes: categories from rules, pairing up transfers between
// your accounts, spotting money moved into savings, and finding repeating
// charges. Also creates the IDs that let us skip duplicates when you
// re-import overlapping statements.

import { cents, dayDiff, merchantKey, median, normText, commonWords, suggestKeyword, keywordMatches, isNameWord } from './util.js';
import { categorizeOne, E_TRANSFER, SAVINGS_WORDS } from './categories.js';

/* ------------------------------------------------------------------
   Duplicate-proof IDs
   A transaction's ID is built from account + date + amount + description,
   plus a counter for identical rows in the same file. So two identical
   coffees on the same day are both kept (#0 and #1), but importing the
   same statement again produces the same IDs, which we then skip.
   ------------------------------------------------------------------ */
export function assignIds(parsed, accountId) {
  const seen = new Map();
  return parsed.map((p) => {
    const base = `${accountId}|${p.date}|${cents(p.amount)}|${p.desc.toUpperCase()}`;
    const n = seen.get(base) || 0;
    seen.set(base, n + 1);
    return { ...p, id: `${base}#${n}` };
  });
}

/* ------------------------------------------------------------------
   Re-run everything. Changes the transactions in place and returns the
   ones that changed (so only those get saved), the repeating charges, and
   the transfer pairs (transaction ID -> the other side of the transfer).
   ------------------------------------------------------------------ */
export function refreshDerived(txns, ctx) {
  const before = new Map(txns.map((t) => [t.id, `${t.category}|${t.categorySource}|${!!t.recurring}`]));

  for (const t of txns) {
    const r = categorizeOne(t, ctx);
    t.category = r.category;
    t.categorySource = r.source;
  }
  const pairs = pairTransfers(txns);
  markSavings(txns, pairs, ctx);
  const recurring = detectRecurring(txns, ctx);
  for (const t of txns) t.recurring = recurring.ids.has(t.id);

  const changed = txns.filter((t) => before.get(t.id) !== `${t.category}|${t.categorySource}|${!!t.recurring}`);
  return { changed, recurring: recurring.groups, pairs };
}

/* ------------------------------------------------------------------
   Transfers: when one side is recognised (e.g. "TD VISA PREAUTH PYMT" on
   chequing), find the other side (e.g. "PAYMENT - THANK YOU" on the Visa,
   or a deposit into savings): same amount, opposite sign, a different
   account, within 3 days. Both are then left out of spending and income.
   Returns a Map: transaction ID -> the transaction on the other side.
   ------------------------------------------------------------------ */
function pairTransfers(txns) {
  const byAmount = new Map();
  for (const t of txns) {
    const k = Math.abs(cents(t.amount));
    if (!k) continue;
    if (!byAmount.has(k)) byAmount.set(k, []);
    byAmount.get(k).push(t);
  }
  const used = new Set();
  const pairs = new Map();
  // A recognised side of a transfer: a transfer, or money put into savings by
  // you or a rule. (Anything unrecognised in a savings account is "Savings" by
  // default, but it can't start a match; it waits to be matched instead.)
  const isTransfer = (o) => o.category === 'transfer' || (o.category === 'savings' && o.categorySource !== 'default');
  // Only take over transactions that weren't sorted by you or your rules,
  // and never an Interac e-Transfer (that's money to or from another person).
  const canTakeOver = (o) => (o.categorySource === 'default' || o.categorySource === 'starter') && !E_TRANSFER.test(normText(o.memo ? `${o.desc} ${o.memo}` : o.desc));

  // Pass 1 pairs two already-recognised sides (e.g. "TD VISA PREAUTH PYMT" with
  // "PAYMENT - THANK YOU"). Pass 2 then looks for an unrecognised partner, such
  // as a plain "DEPOSIT" into savings. Doing it in this order means a same-day
  // refund or e-Transfer of the same amount can't steal the real partner.
  for (const pass of [1, 2]) {
    for (const t of txns) {
      if (!isTransfer(t) || t.categorySource === 'pair' || used.has(t.id)) continue;
      let best = null;
      let bestGap = Infinity;
      for (const o of byAmount.get(Math.abs(cents(t.amount))) || []) {
        if (o === t || o.account === t.account || used.has(o.id)) continue;
        if (Math.sign(o.amount) !== -Math.sign(t.amount)) continue;
        if (pass === 1 ? !isTransfer(o) : isTransfer(o) || !canTakeOver(o)) continue;
        const gap = Math.abs(dayDiff(t.date, o.date));
        if (gap <= 3 && gap < bestGap) { best = o; bestGap = gap; }
      }
      if (best) {
        used.add(t.id);
        used.add(best.id);
        pairs.set(t.id, best);
        pairs.set(best.id, t);
        if (!isTransfer(best)) { best.category = 'transfer'; best.categorySource = 'pair'; }
      }
    }
  }
  return pairs;
}

/* ------------------------------------------------------------------
   Savings. Money moved into an account marked "Savings" counts as saved:
   it's not spending, but it's subtracted from what's left over, because
   you don't plan to touch it.
   - A transfer between a savings account and an everyday account (chequing
     or card) is counted ONCE: the everyday side goes in "Savings", the
     savings side stays a Transfer. Money taken back out of savings into
     chequing also lands in "Savings" (as a negative, lowering what you saved).
   - A transfer whose other side isn't imported: on a savings account it's
     "Savings"; on chequing it's "Savings" when the description points to
     your savings (its last 4 digits, or words like TFSA or SAVINGS).
   Your own picks (made by tapping a category) are never changed.
   ------------------------------------------------------------------ */
function markSavings(txns, pairs, ctx) {
  const typeOf = (t) => ctx.accounts.get(t.account)?.type || 'chequing';
  const savingsAccounts = [...ctx.accounts.values()].filter((a) => a.type === 'savings');
  if (!savingsAccounts.length) return;
  const last4s = savingsAccounts.flatMap((a) => (a.ofxLinks || (a.ofx ? [a.ofx] : [])).map((l) => l.last4)).filter(Boolean);
  // Does a chequing transfer's description point to one of your savings accounts?
  const pointsToSavings = (t) => {
    const nd = normText(t.memo ? `${t.desc} ${t.memo}` : t.desc);
    if (SAVINGS_WORDS.test(nd)) return true;
    return nd.split(' ').some((w) => /^\d{4,}$/.test(w) && last4s.some((l) => w.endsWith(l)));
  };
  const auto = (t) => t.categorySource !== 'manual';

  const toTransfer = (t) => { if (t.category === 'savings') { t.category = 'transfer'; t.categorySource = 'pair'; } };
  for (const t of txns) {
    if (!auto(t) || (t.category !== 'transfer' && t.category !== 'savings')) continue;
    const other = pairs.get(t.id);
    const mine = typeOf(t) === 'savings';
    if (other) {
      const otherIsSavings = typeOf(other) === 'savings';
      if (mine && otherIsSavings) { toTransfer(t); continue; } // between two savings accounts: not new savings
      if (!mine && !otherIsSavings) continue; // e.g. a card payment: stays as it is
      if (mine) toTransfer(t); // the savings side stays a Transfer...
      // ...and the everyday side counts, unless you marked the savings side as Savings yourself
      else if (t.category === 'transfer' && !(other.category === 'savings' && other.categorySource === 'manual')) {
        t.category = 'savings'; t.categorySource = 'savings';
      }
    } else if (mine || pointsToSavings(t)) {
      if (t.category === 'transfer') { t.category = 'savings'; t.categorySource = 'savings'; }
    }
  }
}

/* ------------------------------------------------------------------
   Repeating charges: same merchant, similar amount, at a regular interval
   (weekly, every 2 weeks, monthly, every 3 months or yearly).
   ------------------------------------------------------------------ */
const PERIODS = [
  { id: 'weekly', label: 'weekly', min: 6, max: 8, minCount: 3 },
  { id: 'biweekly', label: 'every 2 weeks', min: 13, max: 16, minCount: 3 },
  { id: 'monthly', label: 'monthly', min: 26, max: 35, minCount: 2 },
  { id: 'quarterly', label: 'every 3 months', min: 84, max: 97, minCount: 2 },
  { id: 'yearly', label: 'yearly', min: 350, max: 380, minCount: 2 },
];

// The keyword for a rule made from a repeating charge. It must match every
// repeat AND name the business, never just payment words like "PRE AUTH PYMT":
//   1. the usual short suggestion ("NETFLIX", "ENBRIDGE"), if every repeat matches it
//   2. else the words all repeats start with, if they include a business name
//      ("ONLINE BILL PMT ROGERS", leaving out a reference number that changes)
//   3. else the first business-name word found in every repeat ("BELL")
export function recurringKeyword(list) {
  const descs = list.map((t) => normText(t.desc));
  const matchesAll = (kw) => !!kw && descs.every((d) => keywordMatches(d, kw));
  const short = suggestKeyword(list[list.length - 1].desc);
  if (matchesAll(short)) return short;
  const shared = commonWords(descs);
  if (shared.split(' ').some(isNameWord)) return shared;
  const word = descs[descs.length - 1].split(' ').find((w) => isNameWord(w) && matchesAll(w));
  return word || short;
}

export function detectRecurring(txns, ctx) {
  const groups = new Map();
  for (const t of txns) {
    if (t.amount >= 0) continue;
    if (ctx.cats.get(t.category)?.kind !== 'spend') continue;
    const key = merchantKey(t.desc);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const ids = new Set();
  const found = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    list.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    const gaps = [];
    for (let i = 1; i < list.length; i++) gaps.push(dayDiff(list[i - 1].date, list[i].date));
    const period = PERIODS.find((p) => median(gaps) >= p.min && median(gaps) <= p.max);
    if (!period || list.length < period.minCount) continue;
    if (gaps.filter((g) => g >= period.min && g <= period.max).length / gaps.length < 0.7) continue;
    const amounts = list.map((t) => -t.amount);
    const typical = median(amounts);
    const similar = amounts.filter((a) => Math.abs(a - typical) <= Math.max(1, typical * 0.15)).length;
    if (similar / amounts.length < 0.7) continue;
    list.forEach((t) => ids.add(t.id));
    const latest = list[list.length - 1];
    found.push({ key, period: period.label, count: list.length, amount: typical, latest, keyword: recurringKeyword(list) });
  }
  found.sort((a, b) => b.amount - a.amount);
  return { ids, groups: found };
}
