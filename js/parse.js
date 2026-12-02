// parse.js — Turns rows from a CSV or Excel file into transactions.
//   - reads amounts written many ways: $1,234.56  -54.23  (54.23)  54.23-  54,23
//   - reads dates many ways: 11/03/2026  2026-11-03  Nov 3, 2026  03-NOV-26
//   - recognises TD's export automatically (no column titles,
//     separate withdrawal and deposit columns)
//   - for other layouts, guesses the columns so you only have to confirm

import { isoDate, round2, normText, todayISO } from './util.js';

/* ------------------------------------------------------------------
   Amounts
   ------------------------------------------------------------------ */
// Reads the number and any "CR" / "DR" marker. CR = a credit (money in, or a
// payment/refund on a card); DR = a debit (money out). The marker is kept
// separate so the caller can decide the sign (see rowsToTransactions).
export function parseAmountParts(raw) {
  if (raw == null) return null;
  if (typeof raw === 'number') return Number.isFinite(raw) ? { value: round2(raw), marker: null } : null;
  let s = String(raw).trim();
  if (!s) return null;
  let marker = null;
  const mk = s.match(/(CR|DR)\.?$/i);               // "54.23 CR", "54.23CR", "80.00 DR"
  if (mk) { marker = mk[1].toUpperCase(); s = s.slice(0, mk.index).trim(); }
  let neg = false;
  const flipIfWrapped = () => { if (/^\(.*\)$/.test(s)) { neg = !neg; s = s.slice(1, -1).trim(); } };

  flipIfWrapped();                                  // (54.23)
  s = s.replace(/[\u2212\u2013\u2014]/g, '-');      // unusual minus signs and dashes
  s = s.replace(/CAD|CA\$|C\$|\$|\s|\u00a0|\u202f/gi, '');
  flipIfWrapped();                                  // $(54.23)
  if (s.endsWith('-')) { neg = !neg; s = s.slice(0, -1); }   // 54.23-
  if (s.startsWith('-')) { neg = !neg; s = s.slice(1); }      // -54.23
  else if (s.startsWith('+')) s = s.slice(1);
  flipIfWrapped();                                  // -(54.23), rare

  // A comma followed by 1-2 digits at the end is a decimal comma (French style: 54,23)
  if (/^\d{1,3}(\.\d{3})*,\d{1,2}$/.test(s) || /^\d+,\d{1,2}$/.test(s)) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');

  if (!/^(\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const v = parseFloat(s);
  return { value: round2(neg ? -v : v), marker };
}

// The signed amount: CR is always money in (+), DR always money out (-).
export function parseAmount(raw) {
  const p = parseAmountParts(raw);
  if (!p) return null;
  if (p.marker === 'CR') return Math.abs(p.value);
  if (p.marker === 'DR') return round2(-Math.abs(p.value));
  return p.value;
}

// Placeholders some banks put in an empty money column
const isPlaceholder = (c) => typeof c === 'string' && /^\s*(-+|\u2013|\u2014|n\/?a|nil)\s*$/i.test(c);

/* ------------------------------------------------------------------
   Dates
   ------------------------------------------------------------------ */
// Exact month names only (English and French), so "SEPHORA" or "MARSHALLS" is never read as a month
const MONTHS = {
  JAN: 1, JANUARY: 1, JANV: 1, JANVIER: 1, FEB: 2, FEBRUARY: 2, FEV: 2, FEVR: 2, FEVRIER: 2,
  MAR: 3, MARCH: 3, MARS: 3, APR: 4, APRIL: 4, AVR: 4, AVRIL: 4, MAY: 5, MAI: 5,
  JUN: 6, JUNE: 6, JUIN: 6, JUL: 7, JULY: 7, JUIL: 7, JUILLET: 7, AUG: 8, AUGUST: 8, AOU: 8, AOUT: 8,
  SEP: 9, SEPT: 9, SEPTEMBER: 9, SEPTEMBRE: 9, OCT: 10, OCTOBER: 10, OCTOBRE: 10,
  NOV: 11, NOVEMBER: 11, NOVEMBRE: 11, DEC: 12, DECEMBER: 12, DECEMBRE: 12,
};
const WEEKDAYS = new Set(['MON', 'MONDAY', 'TUE', 'TUES', 'TUESDAY', 'WED', 'WEDNESDAY', 'THU', 'THUR', 'THURS',
  'THURSDAY', 'FRI', 'FRIDAY', 'SAT', 'SATURDAY', 'SUN', 'SUNDAY', 'LUN', 'LUNDI', 'MAR', 'MARDI', 'MER', 'MERCREDI',
  'JEU', 'JEUDI', 'VEN', 'VENDREDI', 'SAM', 'SAMEDI', 'DIM', 'DIMANCHE']);
const plain = (word) => word.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const monthNum = (word) => MONTHS[plain(word)] || null;
const fullYear = (y) => (y < 100 ? 2000 + y : y);

// Break a date into pieces. Returns { y, m, d } when the order is certain,
// { a, b, y } when it could be month/day or day/month, or null.
export function dateTokens(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number') {
    // An Excel date that arrived as a plain whole number (amounts have cents)
    if (Number.isInteger(raw) && raw > 20000 && raw < 80000) {
      const iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86400000).toISOString().slice(0, 10);
      const [y, m, d] = iso.split('-').map(Number);
      return { y, m, d };
    }
    return null;
  }
  const s = String(raw).trim().toUpperCase();
  let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);           // 2026-11-03
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = s.match(/^(\d{4})(\d{2})(\d{2})$/);                            // 20261103
  if (m) return { y: +m[1], m: +m[2], d: +m[3] };
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/);        // 11/03/2026
  if (m) return { a: +m[1], b: +m[2], y: fullYear(+m[3]) };

  // Dates with a month name: "Nov 3, 2026", "03-NOV-26", "Tue 3 Nov"
  const parts = s.split(/[^0-9A-Z\u00C0-\u00DC]+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 5) return null;
  // The month is the LAST month-name word ("MAR 3 MARS" = mardi 3 mars)
  let mi = -1;
  parts.forEach((p, i) => { if (monthNum(p)) mi = i; });
  if (mi < 0) return null;
  // Every other word must be a number or a weekday name, so "MAY'S BAKERY 12" isn't read as a date
  if (parts.some((p, i) => i !== mi && !/^\d{1,4}$/.test(p) && !WEEKDAYS.has(plain(p)))) return null;
  const nums = parts.filter((p, i) => i !== mi && /^\d{1,4}$/.test(p)).map(Number);
  if (!nums.length || nums.length > 2) return null;
  let d, y;
  if (nums.length === 1) { d = nums[0]; y = null; }
  else if (nums[0] > 31) { y = nums[0]; d = nums[1]; }
  else if (nums[1] > 31 || String(nums[1]).length === 4) { d = nums[0]; y = nums[1]; }
  else { d = nums[0]; y = fullYear(nums[1]); }
  if (y == null) {
    // No year written: assume this year, or last year if that would be in the future
    const today = todayISO();
    y = +today.slice(0, 4);
    const guess = isoDate(y, monthNum(parts[mi]), d);
    if (guess && guess > today) y -= 1;
  }
  return { y: fullYear(y), m: monthNum(parts[mi]), d };
}

// order: 'MDY' (TD and most of North America), 'DMY' or 'YMD'
export function parseDate(raw, order = 'MDY') {
  const t = dateTokens(raw);
  if (!t) return null;
  if (t.m != null) return isoDate(t.y, t.m, t.d);
  if (order === 'DMY') return isoDate(t.y, t.b, t.a);
  return isoDate(t.y, t.a, t.b);
}

// Look at many dates from one column and work out the order.
export function detectDateOrder(values) {
  let mdyPossible = true;
  let dmyPossible = true;
  let ambiguousOnly = true;
  let slashDates = 0;
  for (const v of values) {
    const t = dateTokens(v);
    if (!t || t.m != null) continue;
    slashDates++;
    if (t.a > 12) mdyPossible = false;
    if (t.b > 12) dmyPossible = false;
    if (t.a > 12 || t.b > 12) ambiguousOnly = false;
  }
  if (!mdyPossible && dmyPossible) return { order: 'DMY', sure: true };
  return { order: 'MDY', sure: slashDates === 0 || !ambiguousOnly || !dmyPossible };
}

/* ------------------------------------------------------------------
   Working out a file's layout
   ------------------------------------------------------------------ */
const isBlank = (c) => c == null || c === '';
const isDateCell = (c) => !isBlank(c) && dateTokens(c) != null && (parseDate(c, 'MDY') || parseDate(c, 'DMY'));
const isNumCell = (c) => !isBlank(c) && parseAmount(c) != null;
const isMoneyCell = (c) => isNumCell(c) || isPlaceholder(c);
const isTextCell = (c) => !isBlank(c) && !isNumCell(c) && !isDateCell(c);

const HEADER_WORDS = {
  date: /\b(transaction date|trans\.? date|date of transaction|posting date|posted date|date)\b/i,
  desc: /(description|merchant|payee|details|memo|narrative|transaction details|name|libell)/i,
  amount: /^(amount|amt|transaction amount|cad amount|montant|value)\b/i,   // also "Amount ($)", "Amount (CAD)"
  debit: /(withdraw|debit|money out|paid out|charges?$|purchases?$|retrait)/i,
  credit: /(deposit|credit|money in|paid in|d[e\u00e9]p[o\u00f4]t)/i,
  balance: /(balance|solde)/i,
};

function headerScore(row) {
  let n = 0;
  for (const c of row) {
    if (isBlank(c) || typeof c !== 'string' || isNumCell(c) || isDateCell(c)) continue;
    if (Object.values(HEADER_WORDS).some((re) => re.test(c))) n++;
  }
  return n;
}

// The most common column count among the data rows
function modeLength(rows) {
  const counts = {};
  for (const r of rows) counts[r.length] = (counts[r.length] || 0) + 1;
  return +Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
}

// Look over a file and describe it: where the data starts, whether it has
// column titles, and our best guess at which column is which.
export function analyzeRows(rows) {
  const trimmed = rows.map((r) => {
    const out = [...r];
    while (out.length && isBlank(out[out.length - 1])) out.pop();
    return out;
  });

  // Data starts at the first row (in the first 40) that has a date and a number
  // AND is followed by more rows like it — so a banner line such as
  // "Statement date, 11/30/2026, Account, 1234567" isn't mistaken for data.
  const looksLikeData = (r) => r && r.some(isDateCell) && r.some(isNumCell);
  const candidates = trimmed.map((r, i) => i).filter((i) => i < 40 && looksLikeData(trimmed[i]));
  const dateColOf = (r) => r.findIndex(isDateCell);
  let dataStart = candidates.find((i) => {
    const next = trimmed.slice(i + 1).find((r) => r.some((c) => !isBlank(c)));
    return !next || (looksLikeData(next) && dateColOf(next) === dateColOf(trimmed[i]));
  });
  if (dataStart == null) dataStart = candidates[0] ?? 0;
  let headerRow = -1;
  for (let i = dataStart - 1; i >= 0 && i >= dataStart - 3; i--) {
    if (headerScore(trimmed[i]) >= 2) { headerRow = i; break; }
  }
  const header = headerRow >= 0 ? trimmed[headerRow].map((c) => String(c ?? '')) : null;
  const data = trimmed.slice(dataStart).filter((r) => r.some((c) => !isBlank(c)));
  const sample = data.slice(0, 60);
  // Count columns BEFORE trimming empty cells at the end, so a TD file where the
  // last column happens to be empty on every row still shows that column.
  const rawSample = rows.slice(dataStart).filter((r) => r.some((c) => !isBlank(c))).slice(0, 60);
  const colCount = Math.max(modeLength(sample), modeLength(rawSample), header ? header.length : 0);

  // What kind of values does each column hold?
  const kinds = [];
  for (let c = 0; c < colCount; c++) {
    let d = 0, n = 0, t = 0, e = 0;
    for (const r of sample) {
      const v = r[c];
      if (isBlank(v) || isPlaceholder(v)) e++;
      else if (isDateCell(v)) d++;
      else if (isNumCell(v)) n++;
      else t++;
    }
    const total = sample.length || 1;
    kinds.push({ date: d / total, num: n / total, text: t / total, empty: e / total, textLen: avgLen(sample, c) });
  }

  const guess = header ? guessFromHeader(header, kinds) : guessFromValues(kinds);
  const dateCol = guess.date ?? 0;
  const { order, sure } = detectDateOrder(sample.map((r) => r[dateCol]));
  guess.dateOrder = order;

  // Is this TD's layout? Date, description, withdrawal, deposit, (balance), no titles.
  let auto = null;
  if (!header && (colCount === 4 || colCount === 5)) {
    const tdLike = sample.filter((r) =>
      isDateCell(r[0]) && isTextCell(r[1]) &&
      (isBlank(r[2]) || isMoneyCell(r[2])) && (isBlank(r[3]) || isMoneyCell(r[3])) &&
      (isNumCell(r[2]) !== isNumCell(r[3]) || (!isNumCell(r[2]) && !isNumCell(r[3])))
    ).length;
    if (sample.length && tdLike / sample.length >= 0.8) {
      auto = 'td';
      Object.assign(guess, { date: 0, desc: 1, amount: null, debit: 2, credit: 3, balance: colCount === 5 ? 4 : null, purchasesPositive: false });
    }
  }
  if (!auto && header && guess.date != null && guess.desc != null && (guess.amount != null || guess.debit != null || guess.credit != null)) {
    auto = 'header';
  }

  return {
    dataStart, headerRow, header, colCount, kinds, guess, auto,
    dateOrderSure: sure,
    signature: signatureOf(header, colCount, kinds),
  };
}

function avgLen(rows, c) {
  let sum = 0, n = 0;
  for (const r of rows) if (!isBlank(r[c])) { sum += String(r[c]).length; n++; }
  return n ? sum / n : 0;
}

function guessFromHeader(header, kinds) {
  const find = (re, skip = []) => header.findIndex((h, i) => !skip.includes(i) && re.test(h.trim()));
  // Money columns must actually hold numbers (so a "Credit Card" name column isn't picked)
  const findMoney = (re, skip = []) => header.findIndex((h, i) => !skip.includes(i) && re.test(h.trim()) && kinds[i] && (kinds[i].num > 0 || kinds[i].empty === 1));
  const g = { date: null, desc: null, amount: null, debit: null, credit: null, balance: null, purchasesPositive: false };
  // Prefer the "transaction date" over the "posted date" when there are two
  const tx = header.findIndex((h) => /transaction date|trans\.? date/i.test(h));
  g.date = tx >= 0 ? tx : find(HEADER_WORDS.date);
  g.balance = nz(find(HEADER_WORDS.balance));
  const used = [g.date, g.balance].filter((x) => x != null && x >= 0);
  g.amount = nz(findMoney(HEADER_WORDS.amount, used));
  if (g.amount == null) {
    g.debit = nz(findMoney(HEADER_WORDS.debit, used));
    g.credit = nz(findMoney(HEADER_WORDS.credit, [...used, g.debit].filter((x) => x != null)));
  }
  g.desc = nz(find(HEADER_WORDS.desc, [...used, g.amount, g.debit, g.credit].filter((x) => x != null)));
  if (g.date < 0) g.date = null;
  // Fall back on the values if a title wasn't recognised
  const byValue = guessFromValues(kinds);
  for (const k of ['date', 'desc']) if (g[k] == null) g[k] = byValue[k];
  if (g.amount == null && g.debit == null && g.credit == null) Object.assign(g, { amount: byValue.amount, debit: byValue.debit, credit: byValue.credit });
  return g;
}
const nz = (i) => (i >= 0 ? i : null);

function guessFromValues(kinds) {
  const g = { date: null, desc: null, amount: null, debit: null, credit: null, balance: null, purchasesPositive: false };
  const idx = kinds.map((k, i) => ({ ...k, i }));
  const dateCol = [...idx].sort((a, b) => b.date - a.date)[0];
  if (dateCol && dateCol.date > 0.5) g.date = dateCol.i;
  const textCol = idx.filter((k) => k.i !== g.date && k.text > 0.5).sort((a, b) => b.textLen - a.textLen)[0];
  if (textCol) g.desc = textCol.i;
  const numCols = idx.filter((k) => k.i !== g.date && k.i !== g.desc && k.num > 0.05);
  // Two "sparse" number columns that take turns = money out / money in
  const sparse = numCols.filter((k) => k.num < 0.95 && k.empty > 0.05);
  if (sparse.length >= 2) { g.debit = sparse[0].i; g.credit = sparse[1].i; }
  else if (numCols.length) g.amount = numCols[0].i;
  return g;
}

// A fingerprint of the layout, so a setup you confirm once is reused next time
function signatureOf(header, colCount, kinds) {
  if (header) return 'H|' + header.map((h) => normText(h)).join('|');
  return 'N|' + colCount + '|' + kinds.map((k) => (k.date > 0.5 ? 'D' : k.text > 0.5 ? 'T' : 'N')).join('');
}

/* ------------------------------------------------------------------
   Turning rows into transactions with a confirmed column setup
   mapping = { date, desc, amount | (debit, credit), balance, dateOrder, purchasesPositive }
   Money out is negative, money in is positive — for every account.
   ------------------------------------------------------------------ */
// startRow: the first data row found by analyzeRows; anything above it
// (account details, a banner line, column titles) is skipped, not read as data.
export function rowsToTransactions(rows, mapping, startRow = 0) {
  const txns = [];
  const bad = [];
  let skippedTop = 0;
  let started = false;

  // Some banks write withdrawals as negative numbers in the withdrawal column.
  // Check which way this file does it so we don't flip them twice.
  const debitMostlyNegative = mostlyNegative(rows, mapping.debit);
  const creditMostlyNegative = mostlyNegative(rows, mapping.credit);

  rows.forEach((row, i) => {
    const line = i + 1;
    if (!row.some((c) => !isBlank(c))) return; // empty line
    if (i < startRow) { skippedTop++; return; }
    const rawDate = row[mapping.date];
    const date = parseDate(rawDate, mapping.dateOrder || 'MDY');
    if (!started) {
      if (!date) { skippedTop++; return; } // titles or account info above the data
      started = true;
    }
    const text = row.map((c) => String(c ?? '')).join(', ');
    if (!date) { bad.push({ line, text, reason: isBlank(rawDate) ? 'No date' : `Couldn't read the date "${rawDate}"` }); return; }

    const desc = String(row[mapping.desc] ?? '').replace(/\s+/g, ' ').trim();
    let amount = null;
    if (mapping.amount != null) {
      const p = parseAmountParts(row[mapping.amount]);
      if (p == null) { bad.push({ line, text, reason: isBlank(row[mapping.amount]) ? 'No amount' : `Couldn't read the amount "${row[mapping.amount]}"` }); return; }
      if (p.marker === 'CR') amount = Math.abs(p.value);            // a credit is always money in
      else if (p.marker === 'DR') amount = round2(-Math.abs(p.value)); // a debit is always money out
      else amount = mapping.purchasesPositive ? round2(-p.value) : p.value;
    } else {
      // "-" or "N/A" in a money column means empty
      const outRaw = mapping.debit != null && !isPlaceholder(row[mapping.debit]) ? row[mapping.debit] : '';
      const inRaw = mapping.credit != null && !isPlaceholder(row[mapping.credit]) ? row[mapping.credit] : '';
      let out = parseAmount(outRaw);
      let inn = parseAmount(inRaw);
      if ((out == null && !isBlank(outRaw)) || (inn == null && !isBlank(inRaw))) {
        bad.push({ line, text, reason: `Couldn't read the amount "${out == null && !isBlank(outRaw) ? outRaw : inRaw}"` });
        return;
      }
      if (out != null && debitMostlyNegative) out = -out;
      if (inn != null && creditMostlyNegative) inn = -inn;
      if (out == null && inn == null) { bad.push({ line, text, reason: 'Both the money-out and money-in columns are empty' }); return; }
      amount = round2((inn || 0) - (out || 0));
    }
    if (!desc) { bad.push({ line, text, reason: 'No description' }); return; }
    const balance = mapping.balance != null ? parseAmount(row[mapping.balance]) : null;
    txns.push({ date, desc, amount, balance, line });
  });
  return { txns, bad, skippedTop };
}

function mostlyNegative(rows, col) {
  if (col == null) return false;
  let neg = 0, total = 0;
  for (const r of rows) {
    const v = isPlaceholder(r[col]) ? null : parseAmount(r[col]);
    if (v == null || v === 0) continue;
    total++;
    if (v < 0) neg++;
  }
  return total > 0 && neg / total > 0.5;
}
