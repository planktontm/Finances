// xlsx.js — Reads the first sheet of an Excel (.xlsx) file, with no outside
// libraries. An .xlsx file is a ZIP folder of XML text files. We:
//   1. find the files inside the ZIP,
//   2. unzip them with Chrome's built-in DecompressionStream,
//   3. pull the cell values out of the XML.
// Dates stored as real Excel dates come back as 'YYYY-MM-DD' text;
// numbers come back as numbers; everything else as text.

export async function readXlsx(buffer) {
  const entries = listZip(buffer);
  const read = async (name) => {
    const e = entries.get(name.toLowerCase());
    // Some programs write tags with a prefix, like <x:row>. Remove those so every file looks the same.
    return e ? (await inflate(buffer, e)).replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1') : '';
  };

  const workbook = await read('xl/workbook.xml');
  if (!workbook) throw new Error("This doesn't look like an Excel workbook.");
  const rels = await read('xl/_rels/workbook.xml.rels');
  const shared = parseSharedStrings(await read('xl/sharedStrings.xml'));
  const dateStyles = parseDateStyles(await read('xl/styles.xml'));
  const date1904 = /date1904="(1|true)"/i.test(workbook);

  const relTargets = {};
  for (const m of rels.matchAll(/<Relationship\b([^>]*)>/g)) {
    const a = attrs(m[1]);
    relTargets[a.Id] = a.Target;
  }

  // Go through the sheets in order and use the first one that has data.
  for (const m of workbook.matchAll(/<sheet\b([^>]*)>/g)) {
    const a = attrs(m[1]);
    const relId = Object.entries(a).find(([k]) => /(^|:)id$/.test(k) && k !== 'sheetId')?.[1];
    let target = relTargets[relId];
    if (!target) continue;
    target = target.replace(/^\.\//, '');
    target = target.startsWith('/') ? target.slice(1) : /^xl\//i.test(target) ? target : 'xl/' + target;
    const xml = await read(target);
    if (!xml) continue;
    const rows = parseSheet(xml, shared, dateStyles, date1904);
    if (rows.some((r) => r.some((c) => c !== ''))) return { rows, sheetName: a.name || '' };
  }
  return { rows: [], sheetName: '' };
}

/* ---------------- ZIP reading ---------------- */

function listZip(buffer) {
  const dv = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  // The "end of central directory" record sits near the end of every ZIP.
  let eocd = -1;
  for (let i = buffer.byteLength - 22; i >= Math.max(0, buffer.byteLength - 65557); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error("This Excel file looks damaged (can't find its contents).");
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const names = new TextDecoder();
  const map = new Map();
  for (let n = 0; n < count && p + 46 <= buffer.byteLength; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true);
    const compressedSize = dv.getUint32(p + 20, true);
    const nameLen = dv.getUint16(p + 28, true);
    const extraLen = dv.getUint16(p + 30, true);
    const commentLen = dv.getUint16(p + 32, true);
    const localOffset = dv.getUint32(p + 42, true);
    const name = names.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    map.set(name.toLowerCase(), { method, compressedSize, localOffset });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return map;
}

async function inflate(buffer, entry) {
  const dv = new DataView(buffer);
  const nameLen = dv.getUint16(entry.localOffset + 26, true);
  const extraLen = dv.getUint16(entry.localOffset + 28, true);
  const start = entry.localOffset + 30 + nameLen + extraLen;
  const data = new Uint8Array(buffer, start, entry.compressedSize);
  let out;
  if (entry.method === 0) out = data; // stored, not compressed
  else if (entry.method === 8) {
    // "deflate" compression — unzipped by the browser itself, offline
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    out = new Uint8Array(await new Response(stream).arrayBuffer());
  } else throw new Error('This Excel file uses an unusual compression method.');
  return new TextDecoder('utf-8').decode(out);
}

/* ---------------- XML helpers ---------------- */

function decodeXml(s) {
  return s
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&amp;/g, '&')
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16))); // Excel's own escapes
}

function attrs(s) {
  const out = {};
  for (const m of s.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decodeXml(m[2] ?? m[3]);
  return out;
}

// All the <t> text pieces inside a cell or shared string, joined
function textOf(s) {
  s = s.replace(/<rPh\b[\s\S]*?<\/rPh>/g, ''); // skip phonetic hints
  return [...s.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => decodeXml(m[1])).join('');
}

function parseSharedStrings(xml) {
  return [...xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)].map((m) => textOf(m[1]));
}

// Which cell styles are dates? Excel stores dates as numbers plus a date "format".
function parseDateStyles(xml) {
  const custom = {};
  for (const m of xml.matchAll(/<numFmt\b([^>]*)>/g)) {
    const a = attrs(m[1]);
    custom[a.numFmtId] = a.formatCode || '';
  }
  const set = new Set();
  const xfs = (xml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || '';
  let i = 0;
  for (const m of xfs.matchAll(/<xf\b([^>]*?)\/?>/g)) {
    const id = parseInt(attrs(m[1]).numFmtId || '0', 10);
    if (isDateFormat(id, custom[id])) set.add(i);
    i++;
  }
  return set;
}

// Built-in Excel date formats: 14-17 and 22 (date + time), plus the Asian-language
// date formats 27-36 and 50-58. (18-21 and 45-47 are times only, not dates.)
function isDateFormat(id, code) {
  if ((id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)) return true;
  if (!code) return false;
  const c = code
    .replace(/"[^"]*"/g, '')     // quoted text, e.g. "CAD"
    .replace(/\[[^\]]*\]/g, '')  // [Red], [$CAD], [h]
    .replace(/\\./g, '')         // escaped characters
    .replace(/[_*]./g, '');      // spacing and fill characters
  if (/[#0?]/.test(c)) return false;          // a number format like  CAD #,##0.00
  return /(^|[^a-z])(d{1,4}|y{2,4})([^a-z]|$)/i.test(c) || /(^|[^a-z])m{1,4}[^a-z]+(d|y)/i.test(c);
}

function serialToISO(n, date1904) {
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(base + Math.floor(n) * 86400000).toISOString().slice(0, 10);
}

function colIndex(ref) {
  const letters = ref.match(/^[A-Z]+/i)?.[0].toUpperCase() || 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

function cellValue(a, inner, shared, dateStyles, date1904) {
  const type = a.t || 'n';
  const v = (inner.match(/<v\b[^>]*>([\s\S]*?)<\/v>/) || [])[1];
  if (type === 's') return v != null ? (shared[parseInt(v, 10)] ?? '') : '';
  if (type === 'inlineStr') return textOf(inner);
  if (type === 'str' || type === 'e') return v != null ? decodeXml(v) : '';
  if (type === 'b') return v === '1' ? 'TRUE' : 'FALSE';
  if (type === 'd') return v ? decodeXml(v).slice(0, 10) : '';
  if (v == null || v === '') return '';
  const num = parseFloat(v);
  if (!Number.isFinite(num)) return decodeXml(v);
  if (a.s != null && dateStyles.has(parseInt(a.s, 10))) return serialToISO(num, date1904);
  return num;
}

function parseSheet(xml, shared, dateStyles, date1904) {
  const rows = [];
  const rowRe = /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g;
  let m;
  let nextRow = 0;
  let lastUsed = -1;
  while ((m = rowRe.exec(xml))) {
    const ra = attrs(m[1]);
    const r = ra.r ? parseInt(ra.r, 10) - 1 : nextRow;
    nextRow = r + 1;
    const row = [];
    if (m[2]) {
      const cellRe = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
      let c;
      let nextCol = 0;
      while ((c = cellRe.exec(m[2]))) {
        const ca = attrs(c[1]);
        const col = ca.r ? colIndex(ca.r) : nextCol;
        nextCol = col + 1;
        row[col] = cellValue(ca, c[2] || '', shared, dateStyles, date1904);
      }
    }
    for (let i = 0; i < row.length; i++) if (row[i] === undefined) row[i] = '';
    const clean = row.map((x) => (typeof x === 'string' ? x.trim() : x));
    if (clean.some((x) => x !== '')) {
      rows[r] = clean;
      if (r > lastUsed) lastUsed = r;
    }
  }
  // Only keep rows up to the last one with data. Formatted-but-empty rows far
  // down the sheet (even row 1,048,576) are ignored, so a big sheet can't freeze the phone.
  rows.length = lastUsed + 1;
  for (let i = 0; i < rows.length; i++) if (!rows[i]) rows[i] = [];
  return rows;
}
