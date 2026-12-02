// ofx.js — Reads OFX files: TD's "Microsoft Money" download (.ofx) and the
// almost identical Quicken download (.qfx). No outside libraries.
//
// OFX is a standard banking format. Unlike CSV, each file says:
//   - which account it's from (type + account number; we keep only the last 4 digits)
//   - a unique ID for every transaction (so duplicates are recognised exactly)
//   - dates and amounts in one fixed format (no guessing)
// Older OFX (version 1) looks like HTML without closing tags; newer OFX
// (version 2) is XML. This reader handles both.

import { parseAmount } from './parse.js';
import { isoDate, round2 } from './util.js';

// Is this text an OFX file?
export function looksLikeOfx(text) {
  const head = text.slice(0, 4000);
  return /OFXHEADER\s*[:=]/i.test(head) || /<\?OFX\b/i.test(head) || /<OFX>/i.test(head);
}

// Every <TAG>...</TAG> block of a given name (aggregates always have closing tags)
function blocks(text, tag) {
  const re = new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'gi');
  return [...text.matchAll(re)].map((m) => m[1]);
}

// The value of a simple field: <TRNAMT>-54.23   (with or without </TRNAMT>)
function field(text, tag) {
  const m = text.match(new RegExp(`<${tag}>\\s*([^<\\r\\n]*)`, 'i'));
  if (!m) return '';
  return m[1].trim()
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, '&');
}

// OFX dates look like 20261103 or 20261103120000.000[-5:EST]; we only need the day
function ofxDate(s) {
  const m = String(s).match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? isoDate(+m[1], +m[2], +m[3]) : null;
}

// What kind of account the file says it is
const ACCOUNT_TYPES = { CHECKING: 'chequing', SAVINGS: 'savings', MONEYMRKT: 'savings', CD: 'savings', CREDITLINE: 'credit' };

/* ------------------------------------------------------------------
   Read a whole OFX file. Returns one entry per account statement in it:
   { kind, type, last4, org, currency, balance, txns: [...], bad: [...] }
   Each transaction: { date, desc, memo, amount, fitid, trnType, line }
   ------------------------------------------------------------------ */
export function readOfx(text) {
  if (!looksLikeOfx(text)) throw new Error("This doesn't look like an OFX (Microsoft Money) file.");
  const org = field(text, 'ORG');
  const statements = [];
  const found = [
    ...blocks(text, 'STMTRS').map((b) => ({ body: b, kind: 'bank', from: blocks(b, 'BANKACCTFROM')[0] || '' })),
    ...blocks(text, 'CCSTMTRS').map((b) => ({ body: b, kind: 'credit', from: blocks(b, 'CCACCTFROM')[0] || '' })),
  ];
  if (!found.length) throw new Error('This OFX file has no account statement in it.');

  for (const { body, kind, from } of found) {
    const acctId = field(from, 'ACCTID').replace(/\s/g, '');
    const acctType = field(from, 'ACCTTYPE').toUpperCase();
    const type = kind === 'credit' ? 'credit' : ACCOUNT_TYPES[acctType] || 'chequing';
    const txns = [];
    const bad = [];
    blocks(body, 'STMTTRN').forEach((t, i) => {
      const line = i + 1; // "line" = the transaction's position in the statement
      const date = ofxDate(field(t, 'DTPOSTED')) || ofxDate(field(t, 'DTUSER'));
      const rawAmount = field(t, 'TRNAMT');
      const amount = parseAmount(rawAmount);
      const name = field(t, 'NAME').replace(/\s+/g, ' ');
      const memo = field(t, 'MEMO').replace(/\s+/g, ' ');
      const text = `${field(t, 'DTPOSTED')}, ${name || memo}, ${rawAmount}`;
      if (!date) { bad.push({ line, text, reason: "Couldn't read the date" }); return; }
      if (amount == null) { bad.push({ line, text, reason: `Couldn't read the amount "${rawAmount}"` }); return; }
      // The description is the payee name; the memo is shown when it adds something
      const desc = name || memo;
      if (!desc) { bad.push({ line, text, reason: 'No description' }); return; }
      txns.push({ date, desc, memo: memo && !desc.toUpperCase().includes(memo.toUpperCase()) ? memo : '', amount: round2(amount),
        fitid: field(t, 'FITID'), trnType: field(t, 'TRNTYPE').toUpperCase(), line });
    });
    fixCardSigns(txns, kind);
    const balAgg = blocks(body, 'LEDGERBAL')[0] || '';
    const balance = balAgg ? { amount: parseAmount(field(balAgg, 'BALAMT')), date: ofxDate(field(balAgg, 'DTASOF')) } : null;
    statements.push({
      kind, type, acctType,
      last4: acctId.replace(/\D/g, '').slice(-4) || acctId.slice(-4),
      org, currency: field(body, 'CURDEF') || 'CAD', balance, txns, bad,
    });
  }
  return statements;
}

// The OFX standard says money out is negative, for cards too. A few banks
// write card purchases as positive numbers instead. If a card statement's
// DEBIT transactions are mostly positive, we flip every amount.
function fixCardSigns(txns, kind) {
  if (kind !== 'credit') return;
  let debitPos = 0, debitNeg = 0;
  for (const t of txns) {
    if (t.trnType !== 'DEBIT' && t.trnType !== 'POS') continue;
    if (t.amount > 0) debitPos++; else if (t.amount < 0) debitNeg++;
  }
  if (debitPos > debitNeg) for (const t of txns) t.amount = round2(-t.amount);
}

/* ------------------------------------------------------------------
   Duplicate-proof IDs from the bank's own transaction ID (FITID).
   The bank's ID is scrambled with a hash before storing, because some
   banks build it from the account number.
   ------------------------------------------------------------------ */
export function ofxIds(txns, accountId) {
  const seen = new Map();
  return txns.map((t) => {
    // No bank ID (rare): fall back to date + amount + description
    const base = t.fitid ? 'f:' + hash(t.fitid) : `d:${t.date}|${Math.round(t.amount * 100)}|${t.desc.toUpperCase()}`;
    const n = seen.get(base) || 0; // a bank repeating an ID inside one file gets a counter
    seen.set(base, n + 1);
    return { ...t, id: `${accountId}|${base}${n ? '#' + n : ''}` };
  });
}

// A fast, non-reversible scramble of a text (cyrb53). Not encryption, just
// a way to avoid storing the bank's raw ID.
function hash(str) {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// A short bank name for suggesting account names ("TD")
export function bankShortName(org) {
  if (/\bTD\b|TDCT|TORONTO.?DOMINION|CANADA TRUST/i.test(org || '')) return 'TD';
  return '';
}
