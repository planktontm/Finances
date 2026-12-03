// backup.js — Password-locked backups of everything in the app.
//
// How the lock works (all done by Chrome's built-in Web Crypto, nothing
// downloaded, nothing sent anywhere):
//   1. Your password is stretched into a key with PBKDF2 (SHA-256, 600,000
//      rounds, plus a random "salt"), which makes guessing passwords very slow.
//   2. Your data is locked with AES-GCM (256-bit), which also detects any
//      change to the file: a wrong password or a damaged file can't be opened.
//   3. The file holds only the salt, the lock settings and the locked data.
//      Your password is never saved anywhere, so it can't be recovered.
//
// The backup is a text file like:
//   { "app": "finances-backup", "format": 1, "created": "...",
//     "kdf": { "name": "PBKDF2", "hash": "SHA-256", "iterations": 600000, "salt": "…" },
//     "cipher": { "name": "AES-GCM", "iv": "…" }, "data": "…locked…" }

export const STORES = ['accounts', 'categories', 'rules', 'settings', 'transactions'];
const FORMAT = 1;
const ITERATIONS = 600000;
const LABEL = new TextEncoder().encode('finances-backup:1'); // tied to the lock, so the file type can't be swapped
export const MIN_PASSWORD = 8;

// A plain message for whoever restores, e.g. "Wrong password, or the file is damaged."
export class BackupError extends Error {}

/* ---------------- Turning bytes into text and back (base64) ---------------- */
function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromBase64(text) {
  const s = atob(text);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

async function keyFrom(password, salt, iterations) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/* ------------------------------------------------------------------
   Lock: data (an object) + password -> the backup file's text
   ------------------------------------------------------------------ */
export async function lockBackup(data, password, { iterations = ITERATIONS } = {}) {
  if (!password || password.length < MIN_PASSWORD) throw new BackupError(`Use a password of at least ${MIN_PASSWORD} characters.`);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFrom(password, salt, iterations);
  const plain = new TextEncoder().encode(JSON.stringify(data));
  const locked = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: LABEL }, key, plain));
  return JSON.stringify({
    app: 'finances-backup', format: FORMAT, created: new Date().toISOString(),
    kdf: { name: 'PBKDF2', hash: 'SHA-256', iterations, salt: toBase64(salt) },
    cipher: { name: 'AES-GCM', iv: toBase64(iv) },
    data: toBase64(locked),
  });
}

// Is this text a backup file made by this app? Returns its outer part, or throws.
export function readWrapper(text) {
  let w;
  try { w = JSON.parse(text); } catch { w = null; }
  if (!w || w.app !== 'finances-backup' || !w.kdf || !w.cipher || typeof w.data !== 'string') {
    throw new BackupError("This isn't a Finances backup file.");
  }
  if (w.format > FORMAT) throw new BackupError('This backup was made by a newer version of the app. Update the app first.');
  if (w.format !== FORMAT || w.kdf.name !== 'PBKDF2' || w.kdf.hash !== 'SHA-256' || w.cipher.name !== 'AES-GCM' ||
      !(w.kdf.iterations >= 100000 && w.kdf.iterations <= 10000000) ||
      typeof w.kdf.salt !== 'string' || typeof w.cipher.iv !== 'string' || !w.data) {
    throw new BackupError("This backup file is damaged and can't be opened.");
  }
  return w;
}

/* ------------------------------------------------------------------
   Unlock: the backup file's text + password -> data, or a plain message
   ------------------------------------------------------------------ */
export async function unlockBackup(text, password) {
  const w = readWrapper(text);
  let plain;
  try {
    const key = await keyFrom(password, fromBase64(w.kdf.salt), w.kdf.iterations);
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(w.cipher.iv), additionalData: LABEL }, key, fromBase64(w.data));
  } catch {
    throw new BackupError('Wrong password, or the file is damaged.');
  }
  let data;
  try { data = JSON.parse(new TextDecoder().decode(plain)); } catch { throw new BackupError("This backup file is damaged and can't be opened."); }
  checkData(data);
  return data;
}

/* ------------------------------------------------------------------
   What goes into a backup: every record of every store
   ------------------------------------------------------------------ */
export function makeData(stores, version) {
  return { app: 'finances', format: FORMAT, created: new Date().toISOString(), version, stores };
}

// Make sure an unlocked backup looks right before anything is replaced.
// Returns a short summary: counts and the date span of the transactions.
export function checkData(data) {
  const bad = () => { throw new BackupError("This backup file is damaged and can't be opened."); };
  if (!data || data.app !== 'finances' || !data.stores) bad();
  for (const name of STORES) if (!Array.isArray(data.stores[name])) bad();
  const { transactions: tx, accounts, categories, rules, settings } = data.stores;
  if (!accounts.every((a) => a && typeof a.id === 'string')) bad();
  if (!categories.every((c) => c && typeof c.id === 'string')) bad();
  if (!rules.every((r) => r && typeof r.id === 'string')) bad();
  if (!settings.every((s) => s && typeof s.key === 'string')) bad();
  if (!tx.every((t) => t && typeof t.id === 'string' && /^\d{4}-\d\d-\d\d$/.test(t.date) &&
    typeof t.amount === 'number' && Number.isFinite(t.amount) && typeof t.account === 'string')) bad();
  let from = null, to = null;
  for (const t of tx) { if (!from || t.date < from) from = t.date; if (!to || t.date > to) to = t.date; }
  return { transactions: tx.length, accounts: accounts.length, rules: rules.filter((r) => !r.starter).length, from, to, created: data.created };
}
