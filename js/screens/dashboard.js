// screens/dashboard.js — The Overview: what came in, what you spent and put
// into savings, spending by category, a week at a time, the last 12 months,
// your savings and your balances.
//
// The date range and accounts chosen at the top apply to everything here
// (and to the Transactions screen). Tap a category, a week or a month to see
// the transactions behind it; the back gesture brings you back here.

import { el, fill, icon, money, fmtDateShort, fmtSpan, fmtMonth, fmtMonthYear, addDays, startOfWeek, startOfMonth, endOfMonth, monthStartOffset, todayISO } from '../util.js';
import { store, catById, setSetting } from '../store.js';
import { bubble, segmented } from '../ui.js';
import { go, drillTo } from '../nav.js';
import { currentRange, makeView, rangeChip, accountChip, pickedAccounts } from '../filters.js';
import { totals, between, byCategory, weekSummary, monthly, latestDate, balanceOf, budgetMonth, percentUsed } from '../analytics.js';
import { openBudgetSheet, budgetsOf, savingsGoal, budgetable } from './budgets.js';
import { backupReminder } from './backups.js';
import { columnChart, splitBar, keyDot } from '../charts.js';

// Series colours, the same in every chart (from the colour-blind-checked set)
const COLOR = { spent: 'var(--c2)', cameIn: 'var(--c3)', saved: 'var(--c1)', left: 'var(--c3)' };

// What you've tapped. Kept while the app is open, so coming back from a
// drill-in shows the same week and month. Months are kept as dates
// ('2026-10-01'), so they stay right when new statements are added.
// "filters" remembers the date range + accounts these were picked under.
const ui = { week: null, budgetMonth: null, trend: 'spent', trendSel: null, savedSel: null, table: false, filters: null };

let chipsHost, body;
const cents = (c) => money(c / 100);
// Money taken off, e.g. "−$12.34" (a negative total, like refunds, shows as "+$12.34")
const minus = (c) => (c > 0 ? '\u2212' + cents(c) : c < 0 ? '+' + cents(-c) : cents(0));

export function render(root) {
  if (!store.txns.length) {
    fill(root, el('div', { class: 'empty' },
      el('div', { class: 'empty-emoji', text: '📊' }),
      el('h2', { text: 'Nothing to show yet' }),
      el('p', { text: 'Import your TD statements and your spending, savings and trends appear here. Everything is worked out on this phone.' }),
      el('button', { class: 'btn btn-primary btn-big', onclick: () => go('import') }, icon('upload'), 'Import statements')));
    return;
  }
  chipsHost = el('div', { class: 'chips', role: 'toolbar', 'aria-label': 'Filters' });
  body = el('div');
  fill(root, el('div', { class: 'sticky-tools' }, chipsHost), body);
  draw();
}

// The filters changed: start again from the newest week and month
function filtersChanged() {
  Object.assign(ui, { week: null, budgetMonth: null, trendSel: null, savedSel: null });
  draw();
}

function draw() {
  fill(chipsHost, rangeChip(filtersChanged), accountChip(filtersChanged));
  // The filters are shared with the Transactions screen. If they were changed
  // there, the week and months you'd picked here no longer apply.
  const filters = JSON.stringify([store.settings.range || null, [...(pickedAccounts() || [])]]);
  if (ui.filters !== filters) Object.assign(ui, { week: null, budgetMonth: null, trendSel: null, savedSel: null, filters });
  const view = makeView();
  const range = currentRange();
  const mine = store.txns.filter((t) => view.inView(t.account)); // picked accounts, every date
  const inRange = between(mine, range.from, range.to);

  if (!inRange.length) {
    fill(body, el('section', { class: 'card empty small' },
      el('p', { text: 'No transactions in this date range for these accounts.' }),
      el('button', { class: 'btn', onclick: async () => { await setSetting('range', { preset: 'all' }); filtersChanged(); } }, 'Show all time')),
    balancesCard(view));
    return;
  }

  // The 12-month charts end with the last month that has transactions in the range
  const latest = latestDate(inRange);
  const months = monthly(mine, view, latest, 12);

  fill(body,
    overviewCard(inRange, view, range),
    backupReminder(draw),
    sortingNotice(inRange),
    budgetCard(mine, view, range),
    categoryCard(inRange, view),
    weekCard(mine, view, range),
    trendCard(months),
    savingsCard(inRange, view, months),
    balancesCard(view));
}

// Opens Transactions showing just these (category, or a week/month)
const drill = (filters) => drillTo('transactions', { filters });

const cardTitle = (title, sub) => el('div', { class: 'card-head' },
  el('h2', { class: 'card-title', text: title }), sub ? el('p', { class: 'card-sub', text: sub }) : null);

/* ------------------------------------------------------------------
   1. Came in − Spent − Put in savings = Left over
   ------------------------------------------------------------------ */
// The big number. Long amounts get a smaller size so they always fit the card.
function hero(text, neg) {
  const size = text.length >= 12 ? ' longer' : text.length >= 11 ? ' long' : '';
  return el('p', { class: 'hero-value' + size + (neg ? ' neg' : ''), text });
}

function overviewCard(list, view, range) {
  const t = totals(list, view);
  const span = store.settings.range?.preset === 'all' ? 'All time' : fmtSpan(range.from, range.to);
  const sub = `${span} · ${list.length} transaction${list.length === 1 ? '' : 's'}`;

  // Only a savings account picked (nothing spent, nothing came in): lead with savings
  if (!t.cameIn && !t.spent && (t.saved || t.interest)) {
    return el('section', { class: 'card overview' },
      el('p', { class: 'hero-label' }, keyDot(COLOR.saved), t.saved >= 0 ? 'Put in savings' : 'Taken out of savings'),
      hero(cents(Math.abs(t.saved))),
      el('p', { class: 'hero-sub', text: sub }),
      el('div', { class: 'ledger' }, ledgerRow(null, 'Interest earned', cents(t.interest))));
  }
  // No income in view (e.g. only a credit card picked): lead with what was spent
  if (t.cameIn <= 0) {
    return el('section', { class: 'card overview' },
      el('p', { class: 'hero-label', text: t.spent < 0 ? 'Refunded' : 'Spent' }),
      hero(cents(Math.abs(t.spent))),
      el('p', { class: 'hero-sub', text: sub }),
      t.saved ? el('div', { class: 'ledger' }, ledgerRow(keyDot(COLOR.saved), t.saved > 0 ? 'Put in savings' : 'Taken out of savings', cents(Math.abs(t.saved)))) : null);
  }

  const parts = [
    { value: t.spent, color: COLOR.spent },
    { value: t.saved, color: COLOR.saved },
    { value: t.left, color: COLOR.left },
  ];
  return el('section', { class: 'card overview' },
    el('p', { class: 'hero-label' }, keyDot(COLOR.left), 'Left over'),
    hero(cents(t.left), t.left < 0),
    el('p', { class: 'hero-sub', text: sub }),
    t.left >= 0
      ? splitBar(parts, `Where the money went: ${cents(t.spent)} spent, ${t.saved > 0 ? `${cents(t.saved)} put in savings, ` : ''}${cents(t.left)} left over`)
      : el('p', { class: 'warn-line' }, icon('alert', 18), el('span', { text: `You spent${t.saved > 0 ? ' and saved' : ''} ${cents(-t.left)} more than came in.` })),
    el('div', { class: 'ledger' },
      ledgerRow(null, 'Came in', cents(t.cameIn)),
      ledgerRow(keyDot(COLOR.spent), 'Spent', minus(t.spent)),
      t.saved >= 0
        ? ledgerRow(keyDot(COLOR.saved), 'Put in savings', minus(t.saved))
        : ledgerRow(keyDot(COLOR.saved), 'Taken out of savings', '+' + cents(-t.saved))));
}

function ledgerRow(dot, label, value) {
  return el('div', { class: 'ledger-row' }, el('span', { class: 'ledger-label' }, dot, label), el('span', { class: 'ledger-value', text: value }));
}

function sortingNotice(list) {
  const n = list.filter((t) => t.category === 'other' && t.categorySource !== 'manual').length;
  if (!n) return null;
  return el('button', { class: 'card notice notice-sort', onclick: () => drill({ needsSorting: true }) },
    el('span', { class: 'notice-emoji', text: '🧩' }),
    el('span', { class: 'notice-text' }, el('strong', { text: `${n} need${n === 1 ? 's' : ''} sorting` }),
      el('span', { text: 'They\'re counted in Other until you pick a category.' })),
    icon('right', 18));
}

/* ------------------------------------------------------------------
   Budgets: one calendar month of spending against your limits, and the
   savings goal. Its own month (with arrows), like the week card.
   ------------------------------------------------------------------ */
function budgetCard(mine, view, range) {
  const budgets = budgetsOf();
  const goal = savingsGoal();
  const hasBudgets = budgetable().some((c) => budgets[c.id] > 0);
  if (!hasBudgets && !goal) {
    return el('section', { class: 'card' }, cardTitle('Budgets'),
      el('p', { class: 'muted', text: 'Set a monthly limit for any category, and a goal for your savings. The app warns you at 80% and when you go over.' }),
      el('button', { class: 'btn btn-wide', onclick: () => openBudgetSheet(draw) }, icon('dollar', 20), 'Set budgets'));
  }
  const host = el('section', { class: 'card budgets' });
  const today = todayISO();
  const thisMonth = startOfMonth(today);
  const firstMonth = startOfMonth(mine.reduce((d, t) => (t.date < d ? t.date : d), today));
  if (!ui.budgetMonth) {
    // Start at the newest month with transactions (within the date range)
    const latest = latestDate(mine.filter((t) => t.date <= range.to)) || today;
    ui.budgetMonth = startOfMonth(latest < today ? latest : today);
  }
  if (ui.budgetMonth < firstMonth) ui.budgetMonth = firstMonth;
  if (ui.budgetMonth > thisMonth) ui.budgetMonth = thisMonth;

  const drawBudgets = () => {
    const month = ui.budgetMonth;
    const b = budgetMonth(mine, view, month, budgets, goal);
    // In the current month, a thin line on each bar marks how far through the month we are
    const isNow = month === thisMonth;
    const day = Number(today.slice(8));
    const days = Number(endOfMonth(month).slice(8));
    const pace = isNow ? day / days : null;
    const step = (n) => () => { ui.budgetMonth = monthStartOffset(month, n); drawBudgets(); };
    fill(host,
      el('div', { class: 'card-head-row' }, el('h2', { class: 'card-title', text: 'Budgets' }),
        el('button', { class: 'link-btn head-link', 'aria-label': 'Edit budgets', onclick: () => openBudgetSheet(draw) }, icon('edit', 18), 'Edit')),
      el('div', { class: 'month-nav' },
        el('button', { class: 'icon-btn small flip', 'aria-label': 'Previous month', disabled: month <= firstMonth, onclick: step(-1) }, icon('right', 18)),
        el('span', { class: 'month-nav-title', text: isNow ? `${fmtMonthYear(month)} · day ${day} of ${days}` : fmtMonthYear(month) }),
        el('button', { class: 'icon-btn small', 'aria-label': 'Next month', disabled: month >= thisMonth, onclick: step(1) }, icon('right', 18))),
      el('div', { class: 'budget-rows' },
        b.items.map((it) => budgetRow(it, pace, month)),
        b.savings ? goalRow(b.savings, pace, month) : null),
      isNow ? el('p', { class: 'muted small', text: 'The thin line on each bar marks today.' }) : null,
      pickedAccounts() ? el('p', { class: 'muted small', text: 'Only the accounts ticked at the top are counted.' }) : null);
  };
  drawBudgets();
  return host;
}

// A bar with a track: how much of a limit or goal is used
function meter(share, color, pace) {
  return el('span', { class: 'meter', 'aria-hidden': 'true' },
    el('span', { class: 'meter-fill', style: { '--bar': color, width: `${Math.min(100, share * 100)}%` } }),
    pace != null ? el('span', { class: 'meter-pace', style: { left: `${pace * 100}%` } }) : null);
}


function budgetRow(it, pace, month) {
  const c = catById(it.id);
  const used = Math.max(0, it.spent);
  const pct = `${percentUsed(used, it.limit)}%`; // whole percent; "100%" only when exactly at the limit
  const status = it.state === 'over' ? `Over by ${cents(it.spent - it.limit)} · ${pct} used`
    : used === it.limit ? 'At the limit · 100% used'
      : it.state === 'near' ? `Close to the limit · ${pct} used · ${cents(it.limit - used)} left`
        : `${pct} used · ${cents(it.limit - used)} left`;
  return el('button', {
    class: 'budget-row ' + it.state, onclick: monthDrill({ month }, { category: c.id }),
    'aria-label': `${c.name}: ${cents(used)} of ${cents(it.limit)}. ${status}`,
  },
    el('span', { class: 'budget-top' }, bubble(c, 'small'), el('span', { class: 'budget-name', text: c.name }),
      el('span', { class: 'budget-amt', text: `${cents(used)} of ${cents(it.limit)}` })),
    // Normal: the category's colour. Close or over: the warning colours, with an icon and words
    meter(it.share, it.state === 'over' ? 'var(--bad)' : it.state === 'near' ? 'var(--warn)' : `var(--c${c.slot || 0})`, pace),
    el('span', { class: 'budget-status' }, it.state === 'ok' ? null : icon('alert', 16), status));
}

function goalRow(g, pace, month) {
  // More taken out of savings than put in this month: say so (as the Savings card does)
  const status = g.saved < 0 ? `${cents(-g.saved)} more taken out than put in`
    : g.reached ? (g.saved > g.goal ? `Goal reached · ${cents(g.saved - g.goal)} extra` : 'Goal reached')
      : `${percentUsed(g.saved, g.goal)}% of the goal · ${cents(g.goal - g.saved)} to go`;
  const amount = `${g.saved < 0 ? minus(-g.saved) : cents(g.saved)} of ${cents(g.goal)}`;
  return el('button', {
    class: 'budget-row goal' + (g.reached ? ' reached' : '') + (g.saved < 0 ? ' near' : ''), onclick: monthDrill({ month }, { category: 'savings' }),
    'aria-label': `Savings goal: ${amount}. ${status}`,
  },
    el('span', { class: 'budget-top' }, bubble(catById('savings'), 'small'), el('span', { class: 'budget-name', text: 'Savings goal' }),
      el('span', { class: 'budget-amt', text: amount })),
    meter(g.share, g.reached ? 'var(--good)' : COLOR.saved, pace),
    el('span', { class: 'budget-status' }, g.reached ? icon('check', 16) : g.saved < 0 ? icon('alert', 16) : null, status));
}

/* ------------------------------------------------------------------
   2. Spending by category: one bar per category, longest first
   ------------------------------------------------------------------ */
function categoryCard(list, view) {
  const { rows, refunds, net } = byCategory(list, view);
  if (!rows.length && !refunds.length) {
    return el('section', { class: 'card' }, cardTitle('Spending by category'), el('p', { class: 'muted', text: 'No spending in this date range.' }));
  }
  const max = rows[0]?.c || 1;
  const pct = (share) => (share < 0.005 ? '<1%' : `${Math.round(share * 100)}%`);
  return el('section', { class: 'card' },
    cardTitle('Spending by category', rows.length ? 'After refunds. Tap one to see its transactions.' : 'Only refunds in this date range.'),
    rows.length ? el('div', { class: 'cat-bars' }, rows.map((r) => {
      const c = catById(r.id);
      return el('button', { class: 'cat-bar', onclick: () => drill({ category: c.id }), 'aria-label': `${c.name}: ${cents(r.c)}, ${pct(r.share)} of spending` },
        bubble(c, 'small'),
        el('span', { class: 'cat-bar-main' },
          el('span', { class: 'cat-bar-top' },
            el('span', { class: 'cat-bar-name', text: c.name }),
            el('span', { class: 'cat-bar-amt', text: cents(r.c) }),
            el('span', { class: 'cat-bar-pct', text: pct(r.share) })),
          el('span', { class: 'cat-bar-track' },
            el('span', { class: 'cat-bar-fill', style: { '--bar': `var(--c${c.slot || 0})`, width: `${Math.max(1, (r.c / max) * 100)}%` } }))));
    })) : null,
    // Categories where refunds were bigger than purchases (e.g. you returned
    // something bought earlier). Listed so the total matches "Spent" above.
    refunds.map((r) => el('div', { class: 'ledger-row refund' },
      el('span', { class: 'ledger-label' }, bubble(catById(r.id), 'small'), `Refunds in ${catById(r.id).name}`),
      el('span', { class: 'ledger-value', text: minus(-r.c) }))),
    // More refunds than purchases overall: say "refunded" rather than a negative "spent"
    el('div', { class: 'ledger-row total' }, el('span', { class: 'ledger-label', text: net < 0 ? 'Total refunded' : 'Total spent' }),
      el('span', { class: 'ledger-value', text: cents(Math.abs(net)) })));
}

/* ------------------------------------------------------------------
   3. One week (Sunday to Saturday), compared with the week before
   ------------------------------------------------------------------ */
function weekCard(mine, view, range) {
  const host = el('section', { class: 'card week' });
  const today = todayISO();
  const thisWeek = startOfWeek(today);
  if (!ui.week) {
    // Start at the newest week with transactions (within the date range)
    const latest = latestDate(mine.filter((t) => t.date <= range.to)) || today;
    ui.week = startOfWeek(latest < today ? latest : today);
  }
  const first = startOfWeek(mine.reduce((d, t) => (t.date < d ? t.date : d), today));
  if (ui.week < first) ui.week = first;
  if (ui.week > thisWeek) ui.week = thisWeek;

  const drawWeek = () => {
    const w = weekSummary(mine, view, ui.week);
    const title = ui.week === thisWeek ? 'This week' : ui.week === addDays(thisWeek, -7) ? 'Last week' : `Week of ${fmtDateShort(ui.week)}`;
    const step = (n) => () => { ui.week = addDays(ui.week, 7 * n); drawWeek(); };
    const head = el('div', { class: 'week-head' },
      el('button', { class: 'icon-btn flip', 'aria-label': 'Previous week', disabled: ui.week <= first, onclick: step(-1) }, icon('right', 20)),
      el('div', { class: 'week-title' }, el('h2', { class: 'card-title', text: title }), el('p', { class: 'card-sub', text: fmtSpan(w.from, w.to) })),
      el('button', { class: 'icon-btn', 'aria-label': 'Next week', disabled: ui.week >= thisWeek, onclick: step(1) }, icon('right', 20)));

    if (!w.count) {
      fill(host, head, el('p', { class: 'muted', text: 'No transactions this week.' }));
      return;
    }
    // This week isn't over yet, so it's "so far" compared with all of last week
    const soFar = ui.week === thisWeek;
    const before = soFar ? 'all of last week' : 'the week before';
    const diff = w.spent - w.prevSpent;
    const change = !w.prevCount ? el('p', { class: 'muted small', text: `No transactions in ${before} to compare with.` })
      : !diff ? el('p', { class: 'change', text: `The same as ${before}` })
        : el('p', { class: 'change ' + (diff > 0 ? 'up' : 'down') },
          el('strong', { text: `${diff > 0 ? '↑' : '↓'} ${cents(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}` }),
          ` than ${before} (${cents(w.prevSpent)})`);

    fill(host, head,
      // More refunds than purchases this week: say "refunded", not "−$50.00 spent"
      el('p', { class: 'week-total' }, el('span', { class: 'week-total-value', text: cents(Math.abs(w.spent)) }),
        el('span', { class: 'week-total-label', text: w.spent < 0 ? ' refunded (more than you spent)' : soFar ? ' spent so far' : ' spent' })),
      change,
      w.top.length ? el('h3', { class: 'section-label', text: 'Top categories' }) : null,
      el('div', { class: 'mini-rows' }, w.top.map((r) => {
        const c = catById(r.id);
        return el('div', { class: 'mini-row2' }, bubble(c, 'small'), el('span', { class: 'mini-name', text: c.name }), el('span', { class: 'mini-amt', text: cents(r.c) }));
      })),
      w.biggest.length ? el('h3', { class: 'section-label', text: 'Biggest purchases' }) : null,
      el('div', { class: 'mini-rows' }, w.biggest.map((t) => el('div', { class: 'mini-row2' },
        bubble(catById(t.category), 'small'),
        el('span', { class: 'mini-name' }, el('span', { class: 'mini-desc', text: t.desc }), el('span', { class: 'mini-date', text: fmtDateShort(t.date) })),
        el('span', { class: 'mini-amt', text: money(-t.amount) })))),
      el('button', { class: 'btn btn-wide', onclick: () => drill({ period: { from: w.from, to: w.to, label: fmtSpan(w.from, w.to) } }) },
        'See this week\'s transactions', icon('right', 18)));
  };
  drawWeek();
  return host;
}

/* ------------------------------------------------------------------
   4. The last 12 months: spending or money in, one column per month
   ------------------------------------------------------------------ */
const monthItem = (r, key, what) => ({
  long: fmtMonth(r.month),
  short: fmtMonth(r.month).slice(0, 1),
  value: r[key] / 100,
  label: `${fmtMonthYear(r.month)}: ${money(r[key] / 100)} ${what}`,
});

function monthDrill(r, extra = {}) {
  return () => drill({ ...extra, period: { from: r.month, to: endOfMonth(r.month), label: fmtMonthYear(r.month) } });
}

function trendCard(months) {
  const host = el('section', { class: 'card' });
  const drawTrend = (focus) => {
    const key = ui.trend;
    const sel = pickedMonth(months, ui.trendSel);
    const r = months[sel];
    const what = key === 'spent' ? 'spent' : 'came in';
    const pick = (i) => { ui.trendSel = months[Math.max(0, Math.min(months.length - 1, i))].month; drawTrend(true); };
    fill(host,
      cardTitle('Month by month', `${fmtMonthYear(months[0].month)} – ${fmtMonthYear(months[months.length - 1].month)}`),
      segmented([{ value: 'spent', label: 'Spent' }, { value: 'cameIn', label: 'Came in' }], key, (v) => { ui.trend = v; drawTrend(); }),
      columnChart({
        items: months.map((m) => monthItem(m, key, what)),
        color: COLOR[key], selected: sel, onSelect: pick,
        title: `${key === 'spent' ? 'Spending' : 'Money in'} per month`,
        empty: key === 'spent' ? 'Nothing spent in these months' : 'No money came in during these months',
      }),
      // Details for the tapped month (the arrows step through months)
      el('div', { class: 'detail' },
        el('div', { class: 'detail-head' },
          el('button', { class: 'icon-btn small flip', 'aria-label': 'Previous month', disabled: sel === 0, onclick: () => pick(sel - 1) }, icon('right', 18)),
          el('strong', { class: 'detail-title', text: fmtMonthYear(r.month) }),
          el('button', { class: 'icon-btn small', 'aria-label': 'Next month', disabled: sel === months.length - 1, onclick: () => pick(sel + 1) }, icon('right', 18))),
        el('div', { class: 'mini-stats' },
          r.spent < 0 ? miniStat('Refunded', cents(-r.spent)) : miniStat('Spent', cents(r.spent)), miniStat('Came in', cents(r.cameIn)),
          miniStat(r.saved >= 0 ? 'Put in savings' : 'Taken out of savings', cents(Math.abs(r.saved))), miniStat('Left over', cents(r.left))),
        el('button', { class: 'btn btn-wide', onclick: monthDrill(r) }, `See ${fmtMonth(r.month)}'s transactions`, icon('right', 18))),
      el('button', { class: 'link-btn', 'aria-expanded': String(ui.table), onclick: () => { ui.table = !ui.table; drawTrend(); } },
        ui.table ? 'Hide table' : 'Show as a table'),
      ui.table ? monthTable(months) : null);
    if (focus) host.querySelectorAll('.cc-col')[sel]?.focus({ preventScroll: true });
  };
  drawTrend();
  return host;
}

// Which column is picked: the month you tapped, or the newest one
function pickedMonth(months, picked) {
  const i = months.findIndex((m) => m.month === picked);
  return i >= 0 ? i : months.length - 1;
}

const miniStat = (label, value) => el('div', { class: 'mini-stat' }, el('span', { class: 'mini-stat-label', text: label }), el('span', { class: 'mini-stat-value', text: value }));

// The same numbers as the chart, as a table (easier to read exactly)
function monthTable(months) {
  return el('div', { class: 'table-wrap' }, el('table', { class: 'data-table' },
    el('thead', {}, el('tr', {}, ['Month', 'Spent', 'Came in', 'Saved', 'Left over'].map((h) => el('th', { scope: 'col', text: h })))),
    el('tbody', {}, [...months].reverse().map((m) => el('tr', {},
      el('th', { scope: 'row', text: fmtMonthYear(m.month) }),
      el('td', { text: cents(m.spent) }), el('td', { text: cents(m.cameIn) }), el('td', { text: m.saved < 0 ? minus(-m.saved) : cents(m.saved) }),
      el('td', { text: cents(m.left) }))))));
}

/* ------------------------------------------------------------------
   5. Savings: what you put in, interest, balance, and month by month
   ------------------------------------------------------------------ */
function savingsCard(list, view, months) {
  const savingsAccounts = store.accounts.filter((a) => a.type === 'savings');
  if (!savingsAccounts.length && !store.txns.some((t) => t.category === 'savings')) {
    return el('section', { class: 'card' }, cardTitle('Savings'),
      el('p', { class: 'muted', text: 'Mark your savings account (like a TFSA) as a "Savings" account, and money you move into it shows here. It\'s taken off what\'s left over, but not counted as spending.' }),
      el('button', { class: 'btn btn-wide', onclick: () => go('settings') }, icon('settings', 20), 'Open Settings'));
  }
  const t = totals(list, view);
  const shown = savingsAccounts.filter((a) => view.inView(a.id)); // follows the account filter
  const host = el('section', { class: 'card savings' });
  const drawSavings = (focus) => {
    const sel = pickedMonth(months, ui.savedSel);
    const r = months[sel];
    const pick = (i) => { ui.savedSel = months[Math.max(0, Math.min(months.length - 1, i))].month; drawSavings(true); };
    fill(host,
      cardTitle('Savings', 'Money moved into savings. Not spending, but taken off what\'s left over.'),
      el('div', { class: 'summary flush' },
        el('div', { class: 'stat stat-saved' }, el('span', { class: 'stat-label', text: t.saved >= 0 ? 'Put in savings' : 'Taken out' }), el('span', { class: 'stat-value', text: cents(Math.abs(t.saved)) })),
        el('div', { class: 'stat stat-in' }, el('span', { class: 'stat-label', text: 'Interest earned' }), el('span', { class: 'stat-value', text: cents(t.interest) }))),
      shown.length ? el('div', { class: 'rows' }, shown.map((a) => balanceRow(a)))
        : savingsAccounts.length ? el('p', { class: 'muted small', text: 'Your savings account isn\'t ticked in the accounts filter, so its balance and interest aren\'t included here.' }) : null,
      el('h3', { class: 'section-label', text: 'Put in savings per month' }),
      columnChart({
        items: months.map((m) => ({ ...monthItem(m, 'saved', 'put in savings'),
          label: `${fmtMonthYear(m.month)}: ${m.saved >= 0 ? `${cents(m.saved)} put in savings` : `${cents(-m.saved)} taken out of savings`}` })),
        color: COLOR.saved, selected: sel, onSelect: pick, title: 'Money put in savings per month', empty: 'Nothing put in savings in these months',
      }),
      el('div', { class: 'detail' },
        el('div', { class: 'detail-head' },
          el('button', { class: 'icon-btn small flip', 'aria-label': 'Previous month', disabled: sel === 0, onclick: () => pick(sel - 1) }, icon('right', 18)),
          el('span', { class: 'detail-title' }, el('strong', { text: fmtMonthYear(r.month) }),
            el('span', { class: 'detail-line', text: r.saved >= 0 ? `${cents(r.saved)} put in` : `${cents(-r.saved)} taken out` })),
          el('button', { class: 'icon-btn small', 'aria-label': 'Next month', disabled: sel === months.length - 1, onclick: () => pick(sel + 1) }, icon('right', 18))),
        el('button', { class: 'btn btn-wide', onclick: monthDrill(r, { category: 'savings' }) }, `See ${fmtMonth(r.month)}'s savings`, icon('right', 18))),
      el('button', { class: 'btn btn-wide', onclick: () => drill({ category: 'savings' }) }, 'See all savings', icon('right', 18)));
    if (focus) host.querySelectorAll('.cc-col')[sel]?.focus({ preventScroll: true });
  };
  drawSavings();
  return host;
}

/* ------------------------------------------------------------------
   6. Balances, as the bank last reported them
   ------------------------------------------------------------------ */
function balanceRow(a) {
  const b = balanceOf(a, store.txns);
  let value = 'No balance yet';
  if (b) {
    if (a.type !== 'credit') value = money(b.amount);
    else value = b.amount < 0 ? `${money(-b.amount)} owed` : b.amount > 0 ? `${money(b.amount)} in credit` : money(0);
  }
  return el('div', { class: 'row static' },
    el('span', { class: 'row-icon' }, icon('bank', 18)),
    el('span', { class: 'row-text' },
      el('span', { class: 'row-title', text: a.name }),
      el('span', { class: 'row-sub', text: b ? `as of ${fmtDateShort(b.date)}` : 'Import an OFX file to see it' })),
    el('span', { class: 'row-value' + (b ? '' : ' muted'), text: value }));
}

function balancesCard(view) {
  const accounts = store.accounts.filter((a) => view.inView(a.id));
  if (!accounts.length) return null;
  return el('section', { class: 'card' }, cardTitle('Balances', 'As your bank last reported them'),
    el('div', { class: 'rows' }, accounts.map((a) => balanceRow(a))));
}
