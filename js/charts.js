// charts.js — Small hand-made charts for the Overview. They're built from
// ordinary page elements (no chart library, nothing downloaded), sized with
// percentages so they fit any phone width.
//
// Chart style (kept the same everywhere):
//   - bars at most 24px thick, rounded only at the end that shows the value,
//     square where they start
//   - thin, solid, light gridlines; numbers and labels in text colours, never
//     in the bar colour
//   - every bar is a button: tap it to see its exact numbers

import { el } from './util.js';

/* ------------------------------------------------------------------
   Axis numbers: a few round steps covering lo..hi (always including 0),
   never smaller than $1 apart and always whole dollars, because the labels
   show whole dollars (so no $2.50 steps; $25 and $250 are fine).
   e.g. niceTicks(0, 1830) -> [0, 500, 1000, 1500, 2000]; niceTicks(0, 3) -> [0, 1, 2, 3]
   ------------------------------------------------------------------ */
export function niceTicks(lo, hi, count = 4) {
  lo = Math.min(0, lo);
  hi = Math.max(0, hi);
  if (hi - lo < 1e-9) hi = lo + count; // nothing to show: a plain $0–$4 axis
  const raw = (hi - lo) / count;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const nice = mag >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10];
  const step = Math.max(1, nice.map((m) => m * mag).find((s) => s >= raw - 1e-9));
  const ticks = [];
  for (let v = Math.floor(lo / step + 1e-9) * step; v < hi + step - 1e-9; v += step) {
    ticks.push(Math.round(v * 100) / 100);
    if (v >= hi - 1e-9) break;
  }
  return ticks;
}

// "$0", "$1,500", "$20K", "−$500" (whole dollars; compact from $10,000)
const whole = new Intl.NumberFormat('en-CA', { maximumFractionDigits: 0 });
export function tickLabel(v) {
  const a = Math.abs(v);
  const s = a >= 10000 ? `$${whole.format(a / 1000)}K` : `$${whole.format(a)}`;
  return v < 0 ? '−' + s : s;
}

/* ------------------------------------------------------------------
   Column chart (one series), e.g. spending per month.
     items:    [{ long: 'Sep', short: 'S', value: 123.45, label: 'Sep 2026: $123.45 spent' }]
     color:    CSS colour for the bars, e.g. 'var(--c2)'
     selected: index of the tapped column (or null)
     onSelect: called with the index when a column is tapped
     title:    what the chart shows (read out by screen readers)
     empty:    the message shown when every value is $0
   Negative values (e.g. more taken out of savings than put in) go below 0.
   ------------------------------------------------------------------ */
export function columnChart({ items, color, selected, onSelect, title, empty = 'Nothing in these months' }) {
  const values = items.map((it) => it.value);
  const allZero = values.every((v) => !v);
  // Every month is $0: just the $0 line and a message, no made-up scale
  const ticks = allZero ? [0] : niceTicks(Math.min(0, ...values), Math.max(0, ...values));
  const lo = ticks[0];
  const hi = allZero ? 1 : ticks[ticks.length - 1];
  const pct = (v) => `${((v - lo) / (hi - lo)) * 100}%`; // distance from the bottom

  const axis = el('div', { class: 'cc-axis', 'aria-hidden': 'true' },
    ticks.map((v) => el('span', { class: 'cc-tick', style: { bottom: pct(v) }, text: tickLabel(v) })));
  const grid = ticks.map((v) => el('div', { class: 'cc-grid' + (v === 0 ? ' zero' : ''), style: { bottom: pct(v) }, 'aria-hidden': 'true' }));

  const cols = el('div', { class: 'cc-cols' }, items.map((it, i) => {
    const bar = it.value ? el('span', {
      class: 'cc-bar' + (it.value < 0 ? ' neg' : ''),
      style: {
        '--bar': color,
        height: `${(Math.abs(it.value) / (hi - lo)) * 100}%`,
        // positive bars stand on the zero line; negative ones hang from it
        ...(it.value >= 0 ? { bottom: pct(0) } : { top: `${100 - parseFloat(pct(0))}%` }),
      },
    }) : null;
    return el('button', {
      class: 'cc-col' + (selected === i ? ' on' : ''),
      'aria-label': it.label, 'aria-pressed': String(selected === i),
      onclick: () => onSelect(i),
    }, bar);
  }));

  const labels = el('div', { class: 'cc-labels', 'aria-hidden': 'true' }, items.map((it, i) =>
    el('span', { class: 'cc-label' + (selected === i ? ' on' : '') }, el('span', { class: 'lbl-long', text: it.long }), el('span', { class: 'lbl-short', text: it.short }))));

  return el('div', { class: 'cc-wrap' },
    el('div', { class: 'cc' + (items.length >= 10 ? ' many' : ''), role: 'group', 'aria-label': title },
      axis,
      el('div', { class: 'cc-plot' }, grid, allZero ? el('p', { class: 'cc-empty' }, el('span', { text: empty })) : null, cols),
      el('span', { class: 'cc-corner' }),
      labels));
}

/* ------------------------------------------------------------------
   Thin segmented bar: one whole split into parts (e.g. what came in, split
   into spent / saved / left over). Each part: { value, color, label }.
   No text inside; the list beside it says what each colour is.
   ------------------------------------------------------------------ */
export function splitBar(parts, ariaLabel) {
  const total = parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  return el('div', { class: 'split-bar', role: 'img', 'aria-label': ariaLabel },
    parts.filter((p) => p.value > 0 && total > 0).map((p) => el('span', {
      class: 'split-part', style: { '--bar': p.color, 'flex-grow': String(p.value / total) },
    })));
}

// A small coloured dot that says which colour a row is in a chart
export const keyDot = (color) => el('span', { class: 'key-dot', style: { '--bar': color }, 'aria-hidden': 'true' });
