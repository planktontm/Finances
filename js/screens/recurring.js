// screens/recurring.js — Review repeating charges the app found
// (e.g. Netflix every month) and tag them as Subscriptions or Bills.
// Your choice becomes a rule, so future charges are sorted the same way.

import { el, money, fmtDateShort, suggestKeyword } from '../util.js';
import { store, catById, setSetting, saveRule, newId } from '../store.js';
import { openSheet, closeSheet, toast, bubble, once } from '../ui.js';

// Repeating charges not yet reviewed and not already in Subscriptions or Bills
export function pendingRecurring() {
  const reviewed = new Set(store.settings.recurringReviewed || []);
  return store.recurring.filter((g) => !reviewed.has(g.key) && !['subscriptions', 'bills'].includes(g.latest.category));
}

export function openRecurringReview(onDone) {
  const sheet = openSheet('Repeating charges', el('div'));
  const markReviewed = (key) => setSetting('recurringReviewed', [...(store.settings.recurringReviewed || []), key]);

  const draw = () => {
    const showAll = store.recurring;
    const pending = new Set(pendingRecurring().map((g) => g.key));
    if (!showAll.length) {
      sheet.setBody(el('p', { class: 'sheet-text', text: 'No repeating charges found yet. They show up after a few months of statements.' }));
      return;
    }
    sheet.setBody(el('div', {},
      el('p', { class: 'sheet-text', text: 'These charges repeat at a regular interval. Rent, phone and insurance are usually Bills; streaming and apps are Subscriptions.' }),
      el('div', { class: 'recur-list' }, showAll.map((g) => {
        const c = catById(g.latest.category);
        const choose = async (catId) => {
          const rule = { id: newId('u:'), keyword: g.keyword || suggestKeyword(g.latest.desc), category: catId, sign: 'any', starter: false, createdAt: Date.now() };
          await saveRule(rule);
          await markReviewed(g.key);
          toast(`${rule.keyword} → ${catById(catId).name}`);
          draw();
          onDone?.();
        };
        return el('div', { class: 'recur-item' + (pending.has(g.key) ? '' : ' done') },
          el('div', { class: 'recur-head' }, bubble(c, 'small'),
            el('div', { class: 'recur-text' },
              el('strong', { text: g.latest.desc }),
              el('span', { class: 'muted small', text: `${money(g.amount)} · ${g.period} · ${g.count} times · last ${fmtDateShort(g.latest.date)}` }),
              el('span', { class: 'muted small', text: `Now in ${c.name}` }))),
          pending.has(g.key) ? el('div', { class: 'recur-actions' },
            // Offer Subscriptions and Bills only if you haven't deleted them
            ['subscriptions', 'bills'].map((id) => store.categories.find((x) => x.id === id))
              .filter(Boolean).filter((x) => x.id !== c.id)
              .map((x) => el('button', { class: 'btn btn-small', onclick: once(() => choose(x.id)) }, `${x.emoji} ${x.name}`)),
            el('button', { class: 'btn btn-small btn-ghost', onclick: once(async () => { await markReviewed(g.key); draw(); onDone?.(); }) }, `Keep in ${c.name}`))
            : null);
      })),
      el('button', { class: 'btn btn-wide', onclick: () => closeSheet() }, 'Done')));
  };
  draw();
}
