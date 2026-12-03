// screens/backups.js — Making and restoring password-locked backups, and the
// monthly reminder. The locking itself is in backup.js.
//
// A backup is a file saved to the phone's Downloads folder. It holds
// everything (transactions, accounts, categories, rules, budgets, settings),
// locked with your password. Restoring replaces everything on the phone.

import { el, icon, fmtDate, fmtDateShort, fmtSpan, todayISO, localDateOf, dayDiff, APP_VERSION } from '../util.js';
import * as db from '../db.js';
import { store, setSetting } from '../store.js';
import { openSheet, closeSheet, toast, field, confirmSheet, once } from '../ui.js';
import { STORES, MIN_PASSWORD, lockBackup, unlockBackup, makeData, readWrapper, checkData } from '../backup.js';

export const REMIND_DAYS = 30;

// Is a reminder due? 30 days after the last backup (or after "Later"),
// and straight away if there's data but no backup yet.
export function backupDue(today = todayISO()) {
  if (!store.txns.length) return false;
  const last = [store.settings.lastBackup, store.settings.backupSnoozed].filter(Boolean).sort().pop();
  return !last || dayDiff(last, today) >= REMIND_DAYS;
}

// "Last backup: Nov 2, 2026 (31 days ago)" or "No backup yet"
export function lastBackupText(today = todayISO()) {
  const last = store.settings.lastBackup;
  if (!last) return 'No backup yet';
  const days = dayDiff(last, today);
  return `Last backup: ${fmtDateShort(last)} (${days === 0 ? 'today' : days === 1 ? 'yesterday' : `${days} days ago`})`;
}

// The reminder card on the Overview (or null when no reminder is due)
export function backupReminder(onChange) {
  if (!backupDue()) return null;
  const last = store.settings.lastBackup;
  return el('section', { class: 'card reminder' },
    el('div', { class: 'reminder-row' },
      el('span', { class: 'notice-emoji', text: '🔐', 'aria-hidden': 'true' }),
      el('span', { class: 'notice-text' },
        el('strong', { text: last ? 'Time for a backup' : 'Make your first backup' }),
        el('span', { text: last ? `${lastBackupText()}.` : 'If this phone is lost or Chrome\'s data is cleared, a backup is the only way to get your data back.' }))),
    el('div', { class: 'btn-row' },
      el('button', { class: 'btn', onclick: once(async () => { await setSetting('backupSnoozed', todayISO()); onChange(); }) }, 'Later'),
      el('button', { class: 'btn btn-primary', onclick: () => openBackupSheet(onChange) }, 'Make a backup')));
}

// Two password boxes with a "show" switch
function passwordBox(autocomplete) {
  return el('input', { class: 'input', type: 'password', autocomplete, autocapitalize: 'off', spellcheck: 'false' });
}
function showSwitch(...inputs) {
  return el('label', { class: 'check-row' },
    el('input', { type: 'checkbox', onchange: (e) => inputs.forEach((i) => { i.type = e.target.checked ? 'text' : 'password'; }) }),
    el('span', { text: 'Show password' }));
}

/* ------------------------------------------------------------------
   Make a backup
   ------------------------------------------------------------------ */
export function openBackupSheet(onDone) {
  const pw1 = passwordBox('new-password');
  const pw2 = passwordBox('new-password');
  const status = el('p', { class: 'status-line', role: 'status' });
  const say = (text, bad = false) => { status.textContent = text; status.classList.toggle('bad-text', bad); };

  const make = async () => {
    if (pw1.value.length < MIN_PASSWORD) { say(`Use a password of at least ${MIN_PASSWORD} characters.`, true); pw1.focus(); return; }
    if (pw1.value !== pw2.value) { say("The two passwords don't match.", true); pw2.focus(); return; }
    say('Locking your backup… this takes a few seconds.');
    try {
      const today = todayISO();
      const stores = {};
      for (const name of STORES) stores[name] = await db.getAll(name);
      // The backup itself remembers that it was made today, so restoring it
      // doesn't immediately ask for a "first backup"
      stores.settings = [...stores.settings.filter((s) => s.key !== 'lastBackup'), { key: 'lastBackup', value: today }];
      const text = await lockBackup(makeData(stores, APP_VERSION), pw1.value);
      saveFile(text, `finances-backup-${today}.json`);
      await setSetting('lastBackup', today);
      await closeSheet();
      toast('Backup saved to your Downloads folder');
      onDone?.();
    } catch (e) {
      say(e.message || "The backup couldn't be made.", true);
    }
  };

  openSheet('Make a backup', el('div', {},
    el('p', { class: 'sheet-text', text: 'Your backup is locked with a password you choose. Write the password down somewhere safe: without it, nobody can open the backup, not even you.' }),
    field('Password', pw1, `At least ${MIN_PASSWORD} characters`),
    field('Type it again', pw2),
    showSwitch(pw1, pw2),
    status,
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(make) }, icon('lock', 20), 'Lock and save backup'),
    el('p', { class: 'muted small', text: 'It\'s saved in your phone\'s Downloads folder as "finances-backup-(date).json". For extra safety, copy that file somewhere other than this phone too (for example your PC). It stays locked wherever it goes.' })));
}

// Save text as a file in Downloads (it never leaves the phone)
function saveFile(text, name) {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
  el('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

/* ------------------------------------------------------------------
   Restore a backup: pick the file, type the password, check what's in
   it, then confirm. Everything on the phone is replaced in one go.
   ------------------------------------------------------------------ */
export function restorePicker() {
  return el('input', {
    type: 'file', class: 'visually-hidden', id: 'restore-picker',
    onchange: async (e) => {
      const file = e.target.files[0];
      e.target.value = '';
      if (!file) return;
      if (file.size > 200 * 1024 * 1024) { toast("That file is too big to be a backup.", { error: true }); return; }
      let text;
      try {
        text = await file.text();
        readWrapper(text); // is it a backup at all?
      } catch (err) {
        toast(err.message || "That file couldn't be read.", { error: true });
        return;
      }
      openUnlockSheet(text, file.name);
    },
  });
}

function openUnlockSheet(text, fileName) {
  const pw = passwordBox('current-password');
  const status = el('p', { class: 'status-line', role: 'status' });
  const say = (msg, bad = false) => { status.textContent = msg; status.classList.toggle('bad-text', bad); };
  const sheet = openSheet('Restore a backup', el('div'));

  const unlock = async () => {
    say('Unlocking… this takes a few seconds.');
    let data;
    try {
      data = await unlockBackup(text, pw.value);
    } catch (e) {
      say(e.message || "This backup couldn't be opened.", true);
      pw.select();
      return;
    }
    const sum = checkData(data);
    sheet.setBody(el('div', {},
      // (the date on this phone's clock, not UTC, so an evening backup shows the right day)
      el('p', { class: 'sheet-text' }, el('strong', { text: 'Unlocked. ' }), localDateOf(sum.created) ? `This backup was made on ${fmtDate(localDateOf(sum.created))}.` : ''),
      el('div', { class: 'ledger' },
        summaryRow('Transactions', String(sum.transactions)),
        sum.from ? summaryRow('Dates', fmtSpan(sum.from, sum.to)) : null,
        summaryRow('Accounts', String(sum.accounts)),
        summaryRow('Your rules', String(sum.rules))),
      el('p', { class: 'warn-line' }, icon('alert', 18), el('span', { text: `Restoring replaces everything on this phone (${store.txns.length} transactions now) with this backup.` })),
      el('button', { class: 'btn btn-danger btn-wide', onclick: once(() => replace(data)) }, 'Replace with this backup'),
      el('button', { class: 'btn btn-wide', onclick: () => closeSheet() }, 'Cancel')));
  };

  const replace = async (data) => {
    const ok = await confirmSheet({
      title: 'Replace everything?', confirmLabel: 'Replace', danger: true,
      message: 'Everything now on this phone is erased and replaced with the backup. If you haven\'t backed up what\'s here now, it will be lost.',
    });
    if (!ok) return;
    try {
      await db.replaceAll(Object.fromEntries(STORES.map((n) => [n, data.stores[n]])));
    } catch (e) {
      toast(e.message || "Restoring didn't work. Nothing was changed.", { error: true });
      return;
    }
    location.reload(); // start fresh with the restored data
  };

  sheet.setBody(el('div', {},
    el('p', { class: 'sheet-text', text: `File: ${fileName}` }),
    field('Backup password', pw),
    showSwitch(pw),
    status,
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(unlock) }, icon('lock', 20), 'Unlock')));
}

const summaryRow = (label, value) => el('div', { class: 'ledger-row' }, el('span', { class: 'ledger-label', text: label }), el('span', { class: 'ledger-value', text: value }));
