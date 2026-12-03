// screens/import.js — Importing statements.
//   1. Pick one or more files (they're read on the phone only):
//      - OFX ("Microsoft Money" in TD EasyWeb) — the main way. Each file says
//        which account it's from, so the app matches accounts by itself.
//      - CSV or Excel — the backup way. TD's CSV is recognised automatically;
//        other layouts are set up once and remembered.
//   2. A preview shows new transactions, skipped duplicates, transfers and
//      any rows that couldn't be read — nothing is saved until you tap Save

import { el, fill, add, icon, moneySigned, fmtDateShort, colLetter, cents, normText } from '../util.js';
import { parseCSV, decodeText } from '../csv.js';
import { looksLikeOfx, readOfx, ofxIds, bankShortName } from '../ofx.js';
import { readXlsx } from '../xlsx.js';
import { analyzeRows, rowsToTransactions } from '../parse.js';
import { assignIds, refreshDerived } from '../derive.js';
import { store, context, catById, acctById, addTxns, recompute, setSetting, saveAccount, newId, ofxLinksOf, sameLink } from '../store.js';
import { openSheet, closeSheet, toast, bubble, segmented, field, typeLabel, once } from '../ui.js';
import { go, currentScreen } from '../nav.js';
import { protectStorage } from '../offline.js';

let session = null; // { files: [...], preview }
let root;

export function render(container) {
  root = container;
  draw();
}

// The hidden file chooser. There's deliberately no file-type filter: Android
// sometimes greys out perfectly good CSV files when one is set. Each file's
// contents are checked instead, with a clear message if it isn't a statement.
function filePicker(id, addToCurrent) {
  return el('input', {
    type: 'file', multiple: true, class: 'visually-hidden', id,
    onchange: (e) => { const files = [...e.target.files]; e.target.value = ''; if (files.length) readFiles(files, addToCurrent); },
  });
}
const pickerButton = (id, label, cls) => el('label', { for: id, class: cls, role: 'button', tabindex: '0',
  onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') document.getElementById(id)?.click(); } }, icon('upload'), label);

function draw() {
  if (currentScreen() !== 'import') return; // you've moved to another tab; it redraws when you come back
  fill(root);
  const picker = filePicker('file-picker', false);

  if (!session) {
    add(root,
      el('div', { class: 'card intro' },
        el('div', { class: 'intro-emoji', text: '📂' }),
        el('h2', { text: 'Import statements' }),
        el('p', { text: 'Choose your TD downloads — you can select several at once. "Microsoft Money" (.ofx) files work best: the app recognises each account by itself. CSV and Excel files work too.' }),
        el('p', { class: 'privacy-note' }, icon('lock', 16), 'Files are read right here on your phone. Nothing is uploaded.'),
        picker,
        pickerButton('file-picker', 'Choose files', 'btn btn-primary btn-big')),
      importedUpTo(),
      el('div', { class: 'card tip' },
        el('strong', { text: 'Tip: ' }), 'In TD EasyWeb, choose "Microsoft Money" as the download format. The first time the app sees an account, it asks you to name it — after that it\'s automatic.'));
    return;
  }

  const p = session.preview;
  const ready = session.files.every((x) => x.error || (x.parsed && x.accountId));
  add(root,
    el('div', { class: 'files' }, session.files.map(fileCard)),
    filePicker('file-picker-more', true),
    el('div', { class: 'add-more' }, pickerButton('file-picker-more', 'Add another file', 'btn btn-wide')),
    p ? previewBlock(p) : null,
    el('div', { class: 'action-bar' },
      el('button', { class: 'btn', onclick: () => { session = null; draw(); } }, 'Cancel'),
      el('button', {
        class: 'btn btn-primary', disabled: !ready || !p || !p.newTxns.length, onclick: once(save),
      }, !ready ? 'Finish the steps above' : p && p.newTxns.length ? `Save ${p.newTxns.length} transaction${p.newTxns.length === 1 ? '' : 's'}` : 'Nothing new to save')));
}

// "TD Chequing · up to Oct 31, 2026" for each account, so you know what to download next
function importedUpTo() {
  if (!store.accounts.length) return null;
  const latest = new Map();
  for (const t of store.txns) if (!latest.has(t.account) || t.date > latest.get(t.account)) latest.set(t.account, t.date);
  return el('div', { class: 'card' },
    el('h3', { class: 'card-title', text: 'Imported so far' }),
    el('div', { class: 'rows' }, store.accounts.map((a) => el('div', { class: 'row static' },
      el('span', { class: 'row-icon' }, icon('bank', 18)),
      el('span', { class: 'row-text' }, el('span', { class: 'row-title', text: a.name }),
        el('span', { class: 'row-sub', text: latest.has(a.id) ? `Up to ${fmtDateShort(latest.get(a.id))}` : 'Nothing imported yet' }))))),
    el('p', { class: 'muted small', text: 'Next time, download from those dates onward. Overlapping days are fine: repeats are skipped.' }));
}

/* ---------------- Reading files ---------------- */
async function readFiles(files, addToCurrent) {
  if (!addToCurrent || !session) session = { files: [], preview: null };
  if (currentScreen() === 'import') fill(root, el('div', { class: 'card loading', text: `Reading ${files.length} file${files.length === 1 ? '' : 's'}…` }));
  for (const file of files) session.files.push(...(await readOne(file)));
  rebuild();
}

// Reads a file into either OFX statements or a table of rows (CSV / Excel)
async function readTable(buffer) {
  const bytes = new Uint8Array(buffer);
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return (await readXlsx(buffer)).rows; // .xlsx (a ZIP)
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) {
    throw new Error('This is an old-style Excel file (.xls). Open it in Excel or Google Sheets, save it as .xlsx or CSV, and import that.');
  }
  if (bytes[0] === 0x25 && bytes[1] === 0x50 && bytes[2] === 0x44 && bytes[3] === 0x46) { // "%PDF"
    throw new Error("PDF statements can't be read. In TD EasyWeb, download the account activity in \"Microsoft Money\" format (.ofx) instead.");
  }
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  if (!utf16 && bytes.subarray(0, 4096).includes(0)) {
    throw new Error("This isn't a statement file (OFX, CSV or Excel). It looks like a picture or another kind of file.");
  }
  const text = decodeText(bytes);
  if (looksLikeOfx(text)) return { ofx: readOfx(text) };
  return parseCSV(text);
}

// The account already linked to this OFX account (same kind + last 4 digits)
const linkedAccount = (st) => store.accounts.find((a) => ofxLinksOf(a).some((l) => sameLink(l, st)));

async function readOne(file) {
  const entry = { name: file.name, rows: null, analysis: null, mapping: null, source: null, parsed: null, accountId: '', error: null };
  try {
    const table = await readTable(await file.arrayBuffer());
    if (table.ofx) {
      // One entry per account in the file (TD gives one account per download)
      return table.ofx.map((st) => ({
        name: table.ofx.length > 1 ? `${file.name} · ••${st.last4}` : file.name,
        format: 'ofx', ofx: st, source: 'ofx', error: null,
        parsed: { txns: st.txns, bad: st.bad, skippedTop: 0 },
        accountId: linkedAccount(st)?.id || '',
      }));
    }
    entry.rows = table;
    if (!entry.rows.some((r) => r.some((c) => c !== ''))) throw new Error('This file is empty.');
    entry.analysis = analyzeRows(entry.rows);
    resolveMapping(entry);               // first guess, before we know the account
    entry.accountId = guessAccount(entry);
    resolveMapping(entry);               // again, now that we know the account type
  } catch (e) {
    entry.error = e.message || String(e);
  }
  return [entry];
}

// Pick the column setup for a file. TD's layout is built in. A layout you set
// up yourself is remembered per account type, because a chequing file and a
// credit card file with the same columns can use opposite signs.
function resolveMapping(fl) {
  if (fl.error || !fl.analysis || fl.format === 'ofx') return;
  const formats = store.settings.formats || {};
  const sig = fl.analysis.signature;
  const type = acctById(fl.accountId)?.type || null;
  // A setup with one amount column only fits the account type it was confirmed for.
  // (Separate money-out / money-in columns can't flip, so those fit any account.)
  const fits = (m) => m && (m.amount == null || !type || m.forType === type);
  // A setup you confirmed for THIS file before picking its account belongs to whatever account you pick
  if (fl.confirmed && !fl.confirmed.forType && type) fl.confirmed.forType = type;
  let mapping = null;
  let source = 'needs';
  fl.suggested = null;
  if (fits(fl.confirmed)) { mapping = fl.confirmed; source = 'saved'; }              // set up just now
  else if (type && formats[`${sig}|${type}`]) { mapping = formats[`${sig}|${type}`]; source = 'saved'; }
  else if (fits(formats[sig])) { mapping = formats[sig]; source = 'saved'; }
  else if (formats[sig] || fl.confirmed) { source = 'check-signs'; fl.suggested = fl.confirmed || formats[sig]; }
  else if (fl.analysis.auto === 'td') { mapping = fl.analysis.guess; source = 'td'; }
  fl.mapping = mapping ? { ...mapping } : null;
  fl.source = source;
  fl.parsed = mapping ? rowsToTransactions(fl.rows, fl.mapping, fl.analysis.dataStart) : null;
}

// "accountactivity (3).csv" -> "accountactivity"; names that are only digits give ''
const stemOf = (name) => name.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/\(\d+\)/g, '').replace(/[\d_\-\s.]+/g, ' ').trim();

function guessAccount(entry) {
  if (entry.parsed) {
    // Best clue: transactions already imported for an account (overlapping statements,
    // from a CSV or an OFX file) — same day and same amount
    const existing = new Set(store.txns.map((t) => `${t.account}|${t.date}|${cents(t.amount)}`));
    let best = '', bestHits = 0;
    for (const a of store.accounts) {
      const hits = entry.parsed.txns.filter((t) => existing.has(`${a.id}|${t.date}|${cents(t.amount)}`)).length;
      if (hits > bestHits) { best = a.id; bestHits = hits; }
    }
    if (best) return best;
  }
  const stem = stemOf(entry.name);
  const remembered = stem ? (store.settings.fileAccounts || {})[stem] : null;
  if (remembered && acctById(remembered)) return remembered;
  return store.accounts.length === 1 ? store.accounts[0].id : '';
}

/* ---------------- Preview ---------------- */
// Same transaction imported from the other kind of file? (a CSV and an OFX
// download of the same days). Same account, day and amount, and descriptions
// that start the same way.
const sameDesc = (a, b) => {
  const x = normText(a).replace(/ /g, ''), y = normText(b).replace(/ /g, '');
  if (x && x === y) return true; // identical, even if short ("KFC", "A&W")
  const n = Math.min(x.length, y.length, 12);
  return n >= 4 && x.slice(0, n) === y.slice(0, n);
};

function rebuild() {
  const existing = new Set(store.txns.map((t) => t.id));
  const seen = new Set();
  const newTxns = [];
  let dupes = 0;
  const bad = [];
  const now = Date.now();
  // For the cross-format check: transactions by account + day + amount
  const loose = new Map();
  const addLoose = (t, file = null) => {
    const k = `${t.account}|${t.date}|${cents(t.amount)}`;
    if (!loose.has(k)) loose.set(k, []);
    loose.get(k).push({ t, used: false, file }); // file: which file in this import it came from (null = already saved)
  };
  for (const t of store.txns) addLoose(t); // already saved (file = null)
  // Is this transaction already saved (or already in this import)?
  //  1. the very same ID, or
  //  2. same account, day, amount and description:
  //     - OFX: always checked, because part of a bank's transaction ID can
  //       change between downloads
  //     - CSV: checked against OFX copies (the same day downloaded both ways)
  // Each saved transaction can only match once, so two identical coffees stay two.
  const isDuplicate = (t, format, file) => {
    // Never compare a file with itself: identical rows in one file are separate purchases
    const list = (loose.get(`${t.account}|${t.date}|${cents(t.amount)}`) || []).filter((c) => c.file !== file);
    const hit = list.find((c) => !c.used && c.t.id === t.id)
      || list.find((c) => !c.used && (format === 'ofx' || (c.t.format || 'csv') !== format) && sameDesc(c.t.desc, t.desc));
    if (hit) hit.used = true;
    return !!hit;
  };
  // A new transaction must never reuse a saved transaction's ID (that would overwrite it)
  const uniqueId = (id) => {
    let out = id;
    for (let n = 2; existing.has(out) || seen.has(out); n++) out = `${id}~${n}`;
    return out;
  };
  for (const fl of session.files) {
    if (fl.error || !fl.parsed) continue;
    bad.push(...fl.parsed.bad.map((b) => ({ ...b, file: fl.name })));
    if (!fl.accountId) continue;
    const format = fl.format === 'ofx' ? 'ofx' : 'csv';
    const withIds = format === 'ofx' ? ofxIds(fl.parsed.txns, fl.accountId) : assignIds(fl.parsed.txns, fl.accountId);
    for (const t of withIds) {
      const nt = { id: t.id, account: fl.accountId, date: t.date, desc: t.desc, memo: t.memo || '', amount: t.amount,
        balance: t.balance ?? null, line: t.line, format, fileName: fl.name, importedAt: now,
        category: 'other', categorySource: 'default', recurring: false };
      if (isDuplicate(nt, format, fl)) { dupes++; continue; }
      nt.id = uniqueId(nt.id);
      seen.add(nt.id);
      addLoose(nt, fl);
      newTxns.push(nt);
    }
  }
  // Sort the new ones exactly as they'll be sorted once saved (copies of existing data are used)
  const combined = store.txns.map((t) => ({ ...t })).concat(newTxns);
  refreshDerived(combined, context());
  session.preview = { newTxns, dupes, bad, transfers: newTxns.filter((t) => t.category === 'transfer').length };
  draw();
}

function fileCard(fl) {
  if (fl.format === 'ofx') return ofxCard(fl);
  let status;
  if (fl.error) status = el('div', { class: 'status bad' }, icon('alert', 18), el('span', { text: fl.error }));
  else if (fl.source === 'td') status = el('div', { class: 'status good' }, icon('check', 18), el('span', { text: 'TD format recognised' }));
  else if (fl.source === 'saved') status = el('div', { class: 'status good' }, icon('check', 18), el('span', { text: 'Using your saved column setup' }));
  else if (fl.source === 'check-signs') status = el('div', { class: 'status warn' }, icon('alert', 18),
    el('span', { text: `${fl.suggested?.forType ? `This layout was set up for a ${typeLabel(fl.suggested.forType).toLowerCase()} account.` : 'This layout was set up before an account was chosen.'} Please check the columns and signs for this ${typeLabel(acctById(fl.accountId)?.type).toLowerCase()} account.` }));
  else status = el('div', { class: 'status warn' }, icon('alert', 18), el('span', { text: 'New layout — tell the app which column is which (just once)' }));

  const accountSelect = el('select', {
    class: 'input', 'aria-label': 'Account for ' + fl.name, value: fl.accountId,
    onchange: (e) => {
      if (e.target.value === '__new') { e.target.value = fl.accountId; openAccountEditor(null, (a) => { fl.accountId = a.id; resolveMapping(fl); rebuild(); }); return; }
      fl.accountId = e.target.value; resolveMapping(fl); rebuild();
    },
  },
  el('option', { value: '', text: 'Choose account…', disabled: true }),
  store.accounts.map((a) => el('option', { value: a.id, text: `${a.name} (${typeLabel(a.type)})` })),
  el('option', { value: '__new', text: '+ Add a new account' }));

  const parsed = fl.parsed;
  return el('div', { class: 'card file-card' + (fl.error ? ' has-error' : '') },
    fileHead(fl),
    status,
    fl.error ? null : el('div', { class: 'file-body' },
      fl.source === 'needs' || fl.source === 'check-signs'
        ? el('button', { class: 'btn btn-primary btn-wide', onclick: () => openMapping(fl) }, fl.source === 'needs' ? 'Set up columns' : 'Check columns')
        : el('button', { class: 'link-btn', onclick: () => openMapping(fl) }, 'Change columns'),
      field('Account', accountSelect, fl.accountId ? null : 'Which account is this statement from?'),
      parsed ? el('div', { class: 'file-stats' },
        el('span', { text: fileSpan(parsed.txns) }),
        parsed.bad.length ? el('span', { class: 'bad-text', text: ` · ${parsed.bad.length} row${parsed.bad.length === 1 ? '' : 's'} couldn't be read` }) : null,
        parsed.skippedTop ? el('span', { class: 'muted', text: ` · ${parsed.skippedTop} line${parsed.skippedTop === 1 ? '' : 's'} at the top skipped (titles)` }) : null) : null));
}

// The top of a file card: its name and a button to drop just this file
function fileHead(fl) {
  return el('div', { class: 'file-head' }, icon('file'), el('span', { class: 'file-name', text: fl.name }),
    el('button', { class: 'icon-btn small', 'aria-label': `Remove ${fl.name} from this import`, onclick: () => removeFile(fl) }, icon('close', 18)));
}
function removeFile(fl) {
  session.files = session.files.filter((x) => x !== fl);
  if (!session.files.length) { session = null; draw(); return; }
  rebuild();
}
// "Oct 1 – Oct 31, 2026 · 42 transactions" — so you can check it's the right month
function fileSpan(txns) {
  if (!txns.length) return 'No transactions in this file';
  let from = txns[0].date, to = txns[0].date;
  for (const t of txns) { if (t.date < from) from = t.date; if (t.date > to) to = t.date; }
  const span = from === to ? fmtDateShort(from) : `${fmtDateShort(from)} – ${fmtDateShort(to)}`;
  return `${span} · ${txns.length} transaction${txns.length === 1 ? '' : 's'}`;
}

// A card for one OFX account statement
function ofxCard(fl) {
  const st = fl.ofx;
  const acct = acctById(fl.accountId);
  const what = `${typeLabel(st.type)} ending in ${st.last4}`;
  return el('div', { class: 'card file-card' },
    fileHead(fl),
    el('div', { class: 'status good' }, icon('check', 18), el('span', { text: `OFX statement · ${what}` })),
    st.currency && st.currency.toUpperCase() !== 'CAD'
      ? el('div', { class: 'status warn' }, icon('alert', 18), el('span', { text: `This statement is in ${st.currency.toUpperCase()}. The app only works in Canadian dollars, so these amounts would be added as if they were CAD.` }))
      : null,
    el('div', { class: 'file-body' },
      acct
        ? el('div', { class: 'ofx-acct' }, icon('bank', 18), el('span', { class: 'ofx-acct-name', text: acct.name }),
          el('button', { class: 'link-btn', onclick: () => openOfxAccountSheet(fl) }, 'Change'))
        : el('div', {},
          el('div', { class: 'status warn' }, icon('alert', 18), el('span', { text: `New account found: ${what}. Give it a name once — next time it's matched automatically.` })),
          el('button', { class: 'btn btn-primary btn-wide', onclick: () => openOfxAccountSheet(fl) }, 'Name this account')),
      el('div', { class: 'file-stats' },
        el('span', { text: fileSpan(fl.parsed.txns) }),
        fl.parsed.bad.length ? el('span', { class: 'bad-text', text: ` · ${fl.parsed.bad.length} couldn't be read` }) : null)));
}

// Name a new OFX account (asked once), or link it to an account you already have.
// For an account that's already linked, "Change" renames it in place or moves
// the link to a different account (it never creates a second account by mistake).
function openOfxAccountSheet(fl, { asNew = false } = {}) {
  const st = fl.ofx;
  const link = { kind: st.kind, last4: st.last4 };
  // asNew: "Create a new account" was tapped on a linked statement (e.g. it was linked to the wrong account)
  const current = asNew ? null : acctById(fl.accountId);
  const bank = bankShortName(st.org);
  const defaultName = (t) => `${bank ? bank + ' ' : ''}${typeLabel(t)} \u2022\u2022${st.last4}`;
  let type = current ? current.type : st.type;
  const name = el('input', { class: 'input', value: current ? current.name : defaultName(st.type), maxlength: '60', autocapitalize: 'words' });
  const pickType = (v) => {
    // Keep the suggested name in step with the type, unless you've typed your own
    if (!current && name.value === defaultName(type)) name.value = defaultName(v);
    type = v;
  };
  const describe = (a) => {
    const links = ofxLinksOf(a).filter((l) => !sameLink(l, link)).map((l) => `\u2022\u2022${l.last4}`);
    return `${a.name} (${typeLabel(a.type)}${links.length ? ` · now ${links.join(', ')}` : ''})`;
  };
  // Link this OFX account to an app account (and to no other)
  const useAccount = async (a) => {
    for (const other of store.accounts) {
      if (other === a || !ofxLinksOf(other).some((l) => sameLink(l, link))) continue;
      other.ofxLinks = ofxLinksOf(other).filter((l) => !sameLink(l, link));
      delete other.ofx;
      await saveAccount(other);
    }
    const links = ofxLinksOf(a);
    a.ofxLinks = links.some((l) => sameLink(l, link)) ? links : [...links, link];
    delete a.ofx;
    await saveAccount(a);
    for (const other of session.files) if (other.format === 'ofx' && sameLink(other.ofx, link)) other.accountId = a.id;
    await recompute();
    await closeSheet();
    rebuild();
  };
  const movingFrom = asNew ? acctById(fl.accountId) : null; // the account it was wrongly linked to
  const others = store.accounts.filter((a) => a !== current && a !== movingFrom);
  openSheet(`${typeLabel(st.type)} ending in ${st.last4}`, el('div', {},
    el('p', { class: 'sheet-text', text: current
      ? `Linked to "${current.name}". You can rename it here, or move this account number to a different account.`
      : 'Name this account once. The app keeps only the last 4 digits to recognise it in future downloads.' }),
    field('Name', name),
    el('span', { class: 'field-label', text: 'Type' }),
    segmented([{ value: 'chequing', label: 'Chequing' }, { value: 'savings', label: 'Savings' }, { value: 'credit', label: 'Credit card' }], type, pickType),
    st.kind === 'bank' && !current ? el('p', { class: 'field-hint', text: 'Check the type: TD\'s files call some savings accounts (like a TFSA) "chequing".' }) : null,
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(async () => {
      if (!name.value.trim()) { name.focus(); toast('Give the account a name'); return; }
      if (current) { // rename in place
        current.name = name.value.trim();
        current.type = type;
        await saveAccount(current);
        await recompute();
        await closeSheet();
        rebuild();
        return;
      }
      await useAccount({ id: newId('a:'), name: name.value.trim(), type });
    }) }, current ? 'Save changes' : 'Save account'),
    others.length ? el('div', {},
      el('h3', { class: 'section-label', text: current ? 'Or move it to a different account' : 'Or use an account you already have' }),
      st.kind === 'credit' && !current ? el('p', { class: 'field-hint', text: 'Got a replacement card with new numbers? Pick your existing card here to keep its history together.' }) : null,
      el('div', { class: 'option-list' }, others.map((a) => el('button', { class: 'option', onclick: once(() => useAccount(a)) },
        icon('bank', 20), el('span', { class: 'option-text', text: describe(a) }))))) : null,
    current ? el('button', { class: 'btn btn-wide btn-ghost', onclick: once(async () => { await closeSheet(); openOfxAccountSheet(fl, { asNew: true }); }) },
      icon('plus'), `Create a new account for \u2022\u2022${st.last4}`) : null));
}

function previewBlock(p) {
  const rows = [...p.newTxns].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : (b.line || 0) - (a.line || 0)));
  return el('div', {},
    el('div', { class: 'card' },
      el('h2', { class: 'card-title', text: 'Preview' }),
      el('div', { class: 'tiles' },
        tile(p.newTxns.length, 'new', 'c1'),
        tile(p.dupes, 'duplicates skipped', 'c0'),
        tile(p.transfers, 'transfers & card payments', 'c3'),
        tile(p.bad.length, "couldn't be read", p.bad.length ? 'c8' : 'c0')),
      p.transfers ? el('p', { class: 'muted small', text: 'Transfers and card payments are left out of spending, so nothing is counted twice.' }) : null),
    p.bad.length ? el('div', { class: 'card bad-card' },
      el('h3', { class: 'card-title', text: "Rows that couldn't be read" }),
      el('p', { class: 'muted small', text: "These won't be saved. If they matter, check them in the file." }),
      el('ul', { class: 'bad-list' }, p.bad.map((b) => el('li', {},
        el('div', { class: 'bad-where', text: `${b.file} · line ${b.line}` }),
        el('div', { class: 'bad-reason', text: b.reason }),
        el('code', { text: b.text }))))) : null,
    rows.length ? el('div', { class: 'card flush' },
      el('h3', { class: 'card-title pad', text: 'New transactions' }),
      el('div', { class: 'tx-list' }, rows.slice(0, 40).map(previewRow)),
      rows.length > 40 ? el('p', { class: 'muted small pad', text: `…and ${rows.length - 40} more. You can fix any category after saving.` }) : null) : null);
}

const tile = (n, label, slot) => el('div', { class: 'tile', style: { '--cat': `var(--${slot})` } },
  el('span', { class: 'tile-num', text: String(n) }), el('span', { class: 'tile-label', text: label }));

function previewRow(t) {
  const c = catById(t.category);
  return el('div', { class: 'tx-row static' }, bubble(c),
    el('span', { class: 'tx-main' }, el('span', { class: 'tx-desc', text: t.desc }),
      el('span', { class: 'tx-meta', text: `${fmtDateShort(t.date)} · ${c.name} · ${acctById(t.account)?.name || ''}` })),
    el('span', { class: 'tx-amt' + (t.amount > 0 ? ' pos' : '') + (c.kind === 'transfer' ? ' muted' : ''), text: moneySigned(t.amount) }));
}

async function save() {
  if (!session?.preview) return;
  const p = session.preview;
  const n = await addTxns(p.newTxns);
  // Remember the account for each file name, and each column setup for its account type
  const fileAccounts = { ...(store.settings.fileAccounts || {}) };
  const formats = { ...(store.settings.formats || {}) };
  for (const fl of session.files) {
    if (fl.error || !fl.accountId) continue;
    if (fl.format === 'ofx') {
      // Keep the latest balance the bank reported (used by the dashboard later)
      const a = acctById(fl.accountId);
      const b = fl.ofx.balance;
      if (a && b && b.amount != null && b.date && (!a.balance || b.date >= a.balance.date)) { a.balance = b; await saveAccount(a); }
      continue;
    }
    const stem = stemOf(fl.name);
    if (stem) fileAccounts[stem] = fl.accountId;
    if (fl.source === 'saved' && fl.mapping) {
      const type = acctById(fl.accountId)?.type;
      const m = { ...fl.mapping, forType: type };
      formats[fl.analysis.signature] = m;
      formats[`${fl.analysis.signature}|${type}`] = m;
    }
  }
  await setSetting('fileAccounts', fileAccounts);
  await setSetting('formats', formats);
  await recompute();
  // Ask Chrome to keep this data even when the phone is low on space
  try { await navigator.storage?.persist?.(); } catch { /* not supported — fine */ }
  session = null;
  toast(`Saved ${n} transaction${n === 1 ? '' : 's'}`);
  protectStorage(); // now there's data worth protecting from Chrome's automatic clean-up
  go('transactions');
}

/* ---------------- Column setup ---------------- */
function openMapping(fl) {
  const an = fl.analysis;
  const m = { ...(fl.mapping || fl.suggested || an.guess) };
  let mode = m.amount != null ? 'single' : 'split';
  if (m.amount == null && m.debit == null && m.credit == null) { mode = 'single'; m.amount = 2; }
  const header = an.header;
  const firstData = fl.rows[an.dataStart] || [];
  const colLabel = (i) => {
    const title = header && header[i] ? header[i] : '';
    const sample = firstData[i] != null && firstData[i] !== '' ? String(firstData[i]) : '';
    return `${colLetter(i)}${title ? ' · ' + title : ''}${sample ? ' — e.g. ' + sample.slice(0, 22) : ''}`;
  };
  const cols = Array.from({ length: an.colCount }, (_, i) => i);
  const colSelect = (key, allowNone) => el('select', {
    class: 'input', value: m[key] == null ? '' : String(m[key]),
    onchange: (e) => { m[key] = e.target.value === '' ? null : +e.target.value; check(); },
  }, allowNone ? el('option', { value: '', text: '— none —' }) : el('option', { value: '', text: '— choose a column —', disabled: true }),
  cols.map((i) => el('option', { value: String(i), text: colLabel(i) })));

  const singleBox = el('div', {});
  const splitBox = el('div', {});
  const posBox = el('input', { type: 'checkbox', checked: !!m.purchasesPositive, onchange: (e) => { m.purchasesPositive = e.target.checked; check(); } });
  add(singleBox, field('Amount column', colSelect('amount')),
    el('label', { class: 'check-row' }, posBox, el('span', { text: 'Purchases show as positive numbers (many credit cards do this)' })));
  add(splitBox, field('Money out (withdrawals, debits, purchases)', colSelect('debit', true)),
    field('Money in (deposits, credits, payments)', colSelect('credit', true)));
  const showMode = () => { singleBox.hidden = mode !== 'single'; splitBox.hidden = mode !== 'split'; };

  const orderSelect = el('select', { class: 'input', value: m.dateOrder || 'MDY', onchange: (e) => { m.dateOrder = e.target.value; check(); } },
    el('option', { value: 'MDY', text: 'Month / Day / Year (11/03/2026)' }),
    el('option', { value: 'DMY', text: 'Day / Month / Year (03/11/2026)' }));

  const checkHost = el('div', { class: 'map-check' });
  const check = () => {
    const mm = { ...m };
    if (mode === 'single') { mm.debit = null; mm.credit = null; } else { mm.amount = null; }
    if (mm.date == null || mm.desc == null || (mm.amount == null && mm.debit == null && mm.credit == null)) {
      fill(checkHost, el('p', { class: 'bad-text', text: 'Pick the date, description and amount columns.' }));
      return null;
    }
    const res = rowsToTransactions(fl.rows, mm, an.dataStart);
    fill(checkHost,
      el('p', { class: res.txns.length ? 'good-text' : 'bad-text', text: `${res.txns.length} rows read${res.bad.length ? ` · ${res.bad.length} couldn't be read` : ''}` }),
      el('p', { class: 'muted small', text: 'Check the signs: purchases should be negative (\u2212), money coming in positive (+).' }),
      el('div', { class: 'mini-list' }, res.txns.slice(0, 4).map((t) => el('div', { class: 'mini-row' },
        el('span', { text: fmtDateShort(t.date) }), el('span', { class: 'mini-desc', text: t.desc }),
        el('span', { class: 'tx-amt' + (t.amount > 0 ? ' pos' : ''), text: moneySigned(t.amount) })))));
    return res.txns.length ? mm : null;
  };

  // A peek at the file so you can see the columns
  const peekRows = fl.rows.slice(Math.max(0, an.headerRow >= 0 ? an.headerRow : an.dataStart), an.dataStart + 4);
  const peek = el('div', { class: 'peek' }, el('table', {},
    el('thead', {}, el('tr', {}, cols.map((i) => el('th', { text: colLetter(i) })))),
    el('tbody', {}, peekRows.map((r) => el('tr', {}, cols.map((i) => el('td', { text: r[i] == null ? '' : String(r[i]) })))))));

  openSheet('Set up columns', el('div', {},
    el('p', { class: 'sheet-text', text: `Tell the app what's in each column of "${fl.name}". This is remembered for files laid out the same way.` }),
    peek,
    field('Date column', colSelect('date')),
    field('Date format', orderSelect, an.dateOrderSure ? null : "The dates in this file could be read either way — check the preview below."),
    field('Description column', colSelect('desc')),
    el('span', { class: 'field-label', text: 'Amounts are in' }),
    segmented([{ value: 'single', label: 'One column' }, { value: 'split', label: 'Out + in columns' }], mode, (v) => { mode = v; showMode(); check(); }),
    singleBox, splitBox,
    el('h3', { class: 'section-label', text: 'Check' }),
    checkHost,
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(async () => {
      const mm = check();
      if (!mm) { toast('Fix the columns first'); return; }
      // Remember this setup for this layout, and for this account type
      const type = acctById(fl.accountId)?.type || null;
      const saved = { ...mm, forType: type };
      fl.confirmed = { ...saved }; // this file's own copy
      const formats = { ...(store.settings.formats || {}), [an.signature]: saved };
      if (type) formats[`${an.signature}|${type}`] = saved;
      await setSetting('formats', formats);
      // Other selected files with the same layout use it too (if their account type fits)
      for (const other of session.files) {
        if (other.error || other.analysis?.signature !== an.signature) continue;
        resolveMapping(other);
        if (!other.accountId && other.parsed) { other.accountId = guessAccount(other); resolveMapping(other); }
      }
      await closeSheet();
      rebuild();
    }) }, 'Use these columns')));
  showMode();
  check();
}

/* ---------------- Adding / editing an account ---------------- */
export function openAccountEditor(account, onSaved) {
  const a = account || { id: newId('a:'), name: '', type: 'chequing' };
  let type = a.type;
  const name = el('input', { class: 'input', value: a.name, placeholder: 'e.g. TD Chequing', maxlength: '60', autocapitalize: 'words' });
  openSheet(account ? 'Edit account' : 'New account', el('div', {},
    field('Name', name, 'Just a name you recognise. Never enter account numbers.'),
    el('span', { class: 'field-label', text: 'Type' }),
    segmented([{ value: 'chequing', label: 'Chequing' }, { value: 'savings', label: 'Savings' }, { value: 'credit', label: 'Credit card' }], type, (v) => { type = v; }),
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(async () => {
      if (!name.value.trim()) { name.focus(); toast('Give the account a name'); return; }
      a.name = name.value.trim();
      a.type = type;
      await saveAccount(a);
      await recompute();
      await closeSheet();
      onSaved?.(a);
    }) }, 'Save account')));
  setTimeout(() => name.focus(), 300);
}
