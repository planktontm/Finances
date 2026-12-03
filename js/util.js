// util.js — Small helpers used everywhere: building page elements safely,
// icons, money and date formatting, and text clean-up.
// Nothing in this file runs by itself; it only provides functions.

/* ------------------------------------------------------------------
   Building page elements
   We never use innerHTML with your data. Text from your statements is
   always inserted as plain text, so an odd description can't inject code.
   ------------------------------------------------------------------ */

// el('div', { class: 'card', onclick: fn }, child1, child2, ...)
export function el(tag, props, ...children) {
  const node = document.createElement(tag);
  let deferredValue;
  for (const [key, val] of Object.entries(props || {})) {
    if (val == null || val === false) continue;
    if (key === 'class') node.className = val;
    else if (key === 'text') node.textContent = val;
    else if (key === 'style') {
      // style.setProperty is allowed by our security policy (inline style text is not)
      for (const [prop, v] of Object.entries(val)) node.style.setProperty(prop, v);
    } else if (key === 'dataset') Object.assign(node.dataset, val);
    else if (key.startsWith('on') && typeof val === 'function') node.addEventListener(key.slice(2).toLowerCase(), val);
    else if (key === 'value') deferredValue = val; // set after options exist (for <select>)
    else if (key === 'checked' || key === 'disabled' || key === 'selected' || key === 'multiple') node[key] = !!val;
    else node.setAttribute(key, val === true ? '' : String(val));
  }
  append(node, children);
  if (deferredValue !== undefined) node.value = deferredValue;
  return node;
}

// The app's version, shown at the bottom of Settings and saved in backups
export const APP_VERSION = '3.2';

// Replace everything inside a node. Empty spots (null, false) are skipped —
// passing null straight to the browser would show the word "null" on screen.
// Always use fill() or add() instead of the browser's own replaceChildren(),
// append() or appendChild() (a test checks this).
export function fill(node, ...children) {
  node.replaceChildren();
  append(node, children);
  return node;
}

// Add to the end of a node, skipping empty spots, like fill()
export function add(node, ...children) {
  append(node, children);
  return node;
}

function append(node, children) {
  for (const child of children) {
    if (child == null || child === false) continue;
    if (Array.isArray(child)) append(node, child);
    else if (child instanceof Node) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

/* ------------------------------------------------------------------
   Icons — simple line drawings written right here (no icon files to load)
   ------------------------------------------------------------------ */
const ICONS = {
  list: 'M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01',
  upload: 'M12 15V3M7 8l5-5 5 5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
  settings: 'M4 6h9M17 6h3M15 4v4M4 12h3M11 12h9M9 10v4M4 18h11M19 18h1M17 16v4',
  search: 'M11 4a7 7 0 1 0 0 14 7 7 0 1 0 0-14zM20 20l-4.2-4.2',
  close: 'M6 6l12 12M18 6L6 18',
  check: 'M5 12.5l4.5 4.5L19 7',
  down: 'M6 9l6 6 6-6',
  right: 'M9 6l6 6-6 6',
  plus: 'M12 5v14M5 12h14',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  repeat: 'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4',
  alert: 'M12 3l10 18H2zM12 10v5M12 18h.01',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  file: 'M6 2h9l5 5v15H6zM14 2v6h6',
  bank: 'M3 10l9-6 9 6M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 8.5h.01',
  dollar: 'M12 2v20M17 6.5C16 5 14.3 4.5 12 4.5c-3 0-4.5 1.4-4.5 3.2 0 4.3 9.5 2.3 9.5 7.1 0 1.9-1.8 3.4-5 3.4-2.4 0-4.2-.8-5.2-2.4',
  edit: 'M4 20h4L19 9l-4-4L4 16zM14 6l4 4',
};

export function icon(name, size = 22) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('width', size);
  s.setAttribute('height', size);
  s.setAttribute('fill', 'none');
  s.setAttribute('stroke', 'currentColor');
  s.setAttribute('stroke-width', '2');
  s.setAttribute('stroke-linecap', 'round');
  s.setAttribute('stroke-linejoin', 'round');
  s.setAttribute('aria-hidden', 'true');
  s.setAttribute('class', 'icon');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', ICONS[name] || '');
  s.appendChild(p);
  return s;
}

/* ------------------------------------------------------------------
   Money
   ------------------------------------------------------------------ */
const moneyFmt = new Intl.NumberFormat('en-CA', { style: 'currency', currency: 'CAD' });
// Uses a real minus sign (−) rather than a hyphen, which reads better
export const money = (n) => moneyFmt.format(Math.abs(n) < 0.005 ? 0 : n).replace('-', '\u2212');
export const moneySigned = (n) => (n > 0 ? '+' : '') + money(n);
export const round2 = (n) => Math.round(n * 100) / 100 || 0; // '|| 0' turns -0 into 0
export const cents = (n) => Math.round(n * 100);

/* ------------------------------------------------------------------
   Dates — always stored as plain text 'YYYY-MM-DD' so time zones never
   shift a purchase onto the wrong day.
   ------------------------------------------------------------------ */
export function isoDate(y, m, d) {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return null; // e.g. Feb 30
  return dt.toISOString().slice(0, 10);
}
// The date (on this phone's clock) of a moment saved as "2026-12-04T01:00:00.000Z"
export function localDateOf(timestamp) {
  const d = new Date(timestamp);
  return Number.isNaN(d.getTime()) ? null : isoDate(d.getFullYear(), d.getMonth() + 1, d.getDate());
}

export function todayISO() {
  const n = new Date();
  return isoDate(n.getFullYear(), n.getMonth() + 1, n.getDate());
}
const toUTC = (iso) => Date.parse(iso + 'T00:00:00Z');
export const addDays = (iso, n) => new Date(toUTC(iso) + n * 86400000).toISOString().slice(0, 10);
export const dayDiff = (a, b) => Math.round((toUTC(b) - toUTC(a)) / 86400000);
export const weekday = (iso) => new Date(toUTC(iso)).getUTCDay(); // 0 = Sunday
export const startOfWeek = (iso) => addDays(iso, -weekday(iso)); // weeks start on Sunday
export const startOfMonth = (iso) => iso.slice(0, 8) + '01';
export function endOfMonth(iso) {
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}
export function monthStartOffset(iso, n) { // first day of the month n months away
  const [y, m] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
}

const longFmt = new Intl.DateTimeFormat('en-CA', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
export const fmtDate = (iso) => longFmt.format(new Date(toUTC(iso)));
export const fmtDateShort = (iso) => shortFmt.format(new Date(toUTC(iso)));
const monthFmt = new Intl.DateTimeFormat('en-CA', { month: 'short', timeZone: 'UTC' });
const monthYearFmt = new Intl.DateTimeFormat('en-CA', { month: 'short', year: 'numeric', timeZone: 'UTC' });
const dayMonthFmt = new Intl.DateTimeFormat('en-CA', { month: 'short', day: 'numeric', timeZone: 'UTC' });
// "Sep" (some phones write "Sept." for Canada; chart labels need 3 letters)
export const fmtMonth = (iso) => monthFmt.format(new Date(toUTC(iso))).replace(/\./g, '').slice(0, 3);
export const fmtMonthYear = (iso) => monthYearFmt.format(new Date(toUTC(iso))); // "Sep 2026"
// A span of days, as short as it can be: "Nov 23 – 29, 2026", "Nov 29 – Dec 5, 2026"
export function fmtSpan(from, to) {
  const year = to.slice(0, 4);
  if (from.slice(0, 4) !== year) return `${fmtDateShort(from)} – ${fmtDateShort(to)}`;
  const end = from.slice(0, 7) === to.slice(0, 7) ? String(Number(to.slice(8))) : dayMonthFmt.format(new Date(toUTC(to)));
  return `${dayMonthFmt.format(new Date(toUTC(from)))} – ${end}, ${year}`;
}

// The date-range filter (shared by every screen)
export const RANGE_PRESETS = [
  { id: 'week', label: 'This week' },
  { id: 'month', label: 'This month' },
  { id: '3months', label: 'Last 3 months' },
  { id: 'year', label: 'This year' },
  { id: 'all', label: 'All time' },
  { id: 'custom', label: 'Custom' },
];
export const DEFAULT_RANGE = { preset: '3months' };

export function resolveRange(range, today = todayISO()) {
  const r = range || DEFAULT_RANGE;
  switch (r.preset) {
    case 'week': { const s = startOfWeek(today); return { from: s, to: addDays(s, 6) }; }
    case 'month': return { from: startOfMonth(today), to: endOfMonth(today) };
    case '3months': return { from: monthStartOffset(today, -2), to: endOfMonth(today) }; // this month + 2 before
    case 'year': return { from: today.slice(0, 4) + '-01-01', to: today.slice(0, 4) + '-12-31' };
    case 'custom': return { from: r.from || '1900-01-01', to: r.to || '2200-12-31' };
    default: return { from: '1900-01-01', to: '2200-12-31' };
  }
}
export function rangeLabel(range) {
  const r = range || DEFAULT_RANGE;
  if (r.preset === 'custom') {
    if (r.from && r.to) return `${fmtDateShort(r.from)} – ${fmtDateShort(r.to)}`;
    return 'Custom';
  }
  return (RANGE_PRESETS.find((p) => p.id === r.preset) || RANGE_PRESETS[2]).label;
}

/* ------------------------------------------------------------------
   Text clean-up for matching descriptions
   ------------------------------------------------------------------ */
// "Café #12 - Main St." -> "CAFE 12 MAIN ST"
export function normText(s) {
  return String(s ?? '')
    .toUpperCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // drop accents
    .replace(/[^A-Z0-9&]+/g, ' ')
    .trim();
}

// Does a rule keyword match a description? Keywords match at the start of a
// word: "SAFEWAY" matches "SAFEWAY #4512", "SAFE" does too,
// but "WAY" does not.
export function keywordMatches(normDesc, normKeyword) {
  return !!normKeyword && (' ' + normDesc).includes(' ' + normKeyword);
}

// Words that say how you paid, not who you paid
const NOISE = new Set(['SQ', 'TST', 'SP', 'PP', 'POS', 'IDP', 'FPOS', 'OPOS', 'APOS', 'PURCHASE', 'ACHAT',
  'PRE', 'AUTH', 'PREAUTH', 'PMT', 'PYMT', 'MP', 'WWW', 'COM', 'CA', 'HTTPS', 'HTTP', 'INC', 'LTD', 'THE']);

// A word is part of a name if it has letters and isn't mostly digits:
// FIT4LESS and 1PASSWORD count; store numbers and IDs like P2C8F1A9 don't.
const meaningful = (tok) => tok.length >= 2 && /[A-Z]/.test(tok) && (tok.match(/\d/g) || []).length / tok.length < 0.4 && !NOISE.has(tok);

// A short name for grouping repeat charges: "NETFLIX.COM 866-579" -> "NETFLIX"
export function merchantKey(desc) {
  const toks = normText(desc).split(' ').filter(meaningful);
  return toks.slice(0, 3).join(' ');
}

// The keyword we suggest when you make a rule from a transaction.
// Uses one word if it's long enough to be specific, otherwise two in a row.
// A word that names a business: has letters, isn't an ID, and isn't a
// payment word like PRE, AUTH, PYMT, ONLINE or TRANSFER.
export const isNameWord = (tok) => meaningful(tok) && !GENERIC.has(tok);

const GENERIC = new Set(['SEND', 'TFR', 'ETFR', 'TRANSFER', 'ETRANSFER', 'INTERAC', 'PAYMENT', 'DEPOSIT', 'ATM',
  'WITHDRAWAL', 'BILL', 'DEBIT', 'CREDIT', 'CHEQUE', 'CHQ', 'MOBILE', 'ONLINE']);
export function suggestKeyword(desc) {
  const toks = normText(desc).split(' ');
  const i = toks.findIndex(meaningful);
  // For things like "SEND E-TFR ***kQz", use the whole description so the
  // rule only matches that one person, not every e-Transfer.
  if (i < 0 || GENERIC.has(toks[i])) return normText(desc).slice(0, 40);
  if (toks[i].length >= 6 || !toks[i + 1] || !meaningful(toks[i + 1])) return toks[i];
  return toks[i] + ' ' + toks[i + 1];
}

// The words at the start that all descriptions share:
// ["ONLINE BILL PMT ROGERS 849201", "ONLINE BILL PMT ROGERS 913377"] -> "ONLINE BILL PMT ROGERS"
export function commonWords(descs) {
  const lists = descs.map((d) => normText(d).split(' ').filter(Boolean));
  if (!lists.length) return '';
  const out = [];
  for (let i = 0; i < lists[0].length; i++) {
    if (lists.every((l) => l[i] === lists[0][i])) out.push(lists[0][i]);
    else break;
  }
  return out.join(' ');
}

export const median = (arr) => {
  if (!arr.length) return 0;
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

export const colLetter = (i) => {
  let s = '';
  i += 1;
  while (i > 0) { const r = (i - 1) % 26; s = String.fromCharCode(65 + r) + s; i = Math.floor((i - 1) / 26); }
  return s;
};
