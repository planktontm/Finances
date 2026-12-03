// screens/budgets.js — Setting your monthly budgets: a limit for any
// spending category, and a goal for how much to put into savings each month.
// Budgets reset every month (nothing carries over). Opened from the
// Overview's Budgets card and from Settings.

import { el, money, todayISO } from '../util.js';
import { parseAmount } from '../parse.js';
import { store, setSetting } from '../store.js';
import { openSheet, closeSheet, toast, bubble, once } from '../ui.js';
import { makeView } from '../filters.js';
import { monthlyAverages } from '../analytics.js';

// Budgets are saved in settings as { categoryId: cents }; the goal as cents
export const budgetsOf = () => store.settings.budgets || {};
export const savingsGoal = () => store.settings.savingsGoal || 0;

// Categories that can have a budget: the spending ones (not Income, Savings or Transfer)
export const budgetable = () => store.categories.filter((c) => c.kind === 'spend');

// "3 budgets · savings goal $300.00" (for Settings)
export function budgetSummary() {
  const n = budgetable().filter((c) => budgetsOf()[c.id] > 0).length;
  const parts = [n ? `${n} budget${n === 1 ? '' : 's'}` : 'No budgets yet'];
  if (savingsGoal()) parts.push(`savings goal ${money(savingsGoal() / 100)}`);
  return parts.join(' · ');
}

const asText = (c) => (c > 0 ? (c / 100).toFixed(2) : '');

export function openBudgetSheet(onSaved) {
  const budgets = budgetsOf();
  // Averages of the last 3 full months, all accounts, as a guide
  const avg = monthlyAverages(store.txns, { ...makeView(), inView: () => true }, todayISO());
  const hint = (c) => (c ? `Usually about $${Math.round(c / 100).toLocaleString('en-CA')}` : null);
  const moneyInput = (value, label) => el('input', {
    class: 'input money-input', type: 'text', inputmode: 'decimal', autocomplete: 'off',
    placeholder: 'No limit', value: asText(value), 'aria-label': label,
  });

  const rows = budgetable().map((c) => ({ c, input: moneyInput(budgets[c.id], `${c.name} budget per month`) }));
  const goalInput = moneyInput(savingsGoal(), 'Savings goal per month');
  goalInput.placeholder = 'No goal';

  // Check every box first; nothing is saved unless all of them make sense
  const read = (input) => {
    const t = input.value.trim();
    if (!t) return 0;
    const v = parseAmount(t);
    if (v == null || v < 0) return null;
    return Math.round(v * 100);
  };
  const save = async () => {
    const out = {};
    for (const { c, input } of rows) {
      const v = read(input);
      input.classList.toggle('invalid', v == null);
      if (v == null) { toast(`"${input.value}" isn't an amount (${c.name})`, { error: true }); input.focus(); return; }
      if (v > 0) out[c.id] = v;
    }
    const goal = read(goalInput);
    goalInput.classList.toggle('invalid', goal == null);
    if (goal == null) { toast(`"${goalInput.value}" isn't an amount (savings goal)`, { error: true }); goalInput.focus(); return; }
    await setSetting('budgets', out);
    await setSetting('savingsGoal', goal || null);
    await closeSheet();
    toast('Budgets saved');
    onSaved?.();
  };

  openSheet('Monthly budgets', el('div', {},
    el('p', { class: 'sheet-text', text: 'Set a limit for any category you like; leave the rest empty. Budgets start fresh on the 1st of each month. The Overview warns you at 80% and when you go over.' }),
    el('div', { class: 'budget-edit' }, rows.map(({ c, input }) => el('label', { class: 'budget-edit-row' },
      bubble(c, 'small'),
      el('span', { class: 'budget-edit-name' }, el('span', { text: c.name }), hint(avg.categories.get(c.id)) ? el('span', { class: 'field-hint', text: hint(avg.categories.get(c.id)) }) : null),
      el('span', { class: 'money-wrap' }, '$', input)))),
    el('h3', { class: 'section-label', text: 'Savings goal' }),
    el('label', { class: 'budget-edit-row' },
      bubble(store.categories.find((c) => c.id === 'savings'), 'small'),
      el('span', { class: 'budget-edit-name' }, el('span', { text: 'Put in savings each month' }), hint(avg.saved) ? el('span', { class: 'field-hint', text: hint(avg.saved) }) : null),
      el('span', { class: 'money-wrap' }, '$', goalInput)),
    el('button', { class: 'btn btn-primary btn-wide', onclick: once(save) }, 'Save budgets')));
}
