// ui.js — Reusable pieces of the interface: bottom sheets (panels that
// slide up from the bottom, easy to reach with a thumb), short pop-up
// messages, and small controls used on several screens.

import { el, icon, fill, add } from './util.js';
import { store } from './store.js';
import { drillId } from './nav.js';

/* ------------------------------------------------------------------
   Bottom sheets. Android's back gesture closes the top sheet, and you can
   also swipe a sheet down by its top bar.
   ------------------------------------------------------------------ */
const stack = [];        // open sheets, top one last
let closing = null;      // the close in progress, so a double-tap can't close twice

export function openSheet(title, body, { onClose } = {}) {
  const host = document.getElementById('sheets');
  const depth = stack.length;
  const backdrop = el('div', { class: 'sheet-backdrop', onclick: () => closeSheet() });
  const bodyWrap = el('div', { class: 'sheet-body' }, body);
  const titleEl = el('h2', { text: title });
  const grip = el('div', { class: 'sheet-grip' },
    el('div', { class: 'sheet-handle', 'aria-hidden': 'true' }),
    el('div', { class: 'sheet-head' }, titleEl,
      el('button', { class: 'icon-btn', 'aria-label': 'Close', onclick: () => closeSheet() }, icon('close'))));
  const panel = el('div', { class: 'sheet', role: 'dialog', 'aria-modal': 'true', 'aria-label': title }, grip, bodyWrap);
  // Each new sheet (and its dimmed background) sits above the previous one
  backdrop.style.setProperty('z-index', String(40 + depth * 2));
  panel.style.setProperty('z-index', String(41 + depth * 2));
  add(host, backdrop, panel);
  requestAnimationFrame(() => { backdrop.classList.add('open'); panel.classList.add('open'); });
  stack.push({ backdrop, panel, onClose });
  history.pushState({ sheet: stack.length, drill: drillId() }, ''); // tagged with the drill-in it belongs to (nav.js)
  document.body.classList.add('sheet-open');
  enableSwipeDown(grip, panel);
  return {
    panel,
    setBody(node) { fill(bodyWrap, node); bodyWrap.scrollTop = 0; },
    setTitle(t) { titleEl.textContent = t; panel.setAttribute('aria-label', t); },
    close: closeSheet,
  };
}

// Close the top sheet. Returns a promise, so you can wait before opening another.
// Tapping Close twice quickly only closes one sheet (and never leaves the app).
export function closeSheet() {
  if (closing) return closing;
  if (!stack.length) return Promise.resolve();
  let resolveClose;
  closing = new Promise((resolve) => { resolveClose = resolve; });
  closing.resolve = resolveClose;
  history.back();
  return closing;
}

window.addEventListener('popstate', () => {
  const top = stack.pop();
  if (top) {
    top.backdrop.classList.remove('open');
    top.panel.classList.remove('open');
    top.panel.style.removeProperty('transform');
    setTimeout(() => { top.backdrop.remove(); top.panel.remove(); }, 260);
    if (!stack.length) document.body.classList.remove('sheet-open');
    top.onClose?.();
  }
  if (closing) { const c = closing; closing = null; c.resolve?.(); }
});

// Drag the sheet's top bar down more than 70px to close it
function enableSwipeDown(grip, panel) {
  let startY = null;
  let dy = 0;
  grip.addEventListener('touchstart', (e) => { startY = e.touches[0].clientY; dy = 0; panel.classList.add('dragging'); }, { passive: true });
  grip.addEventListener('touchmove', (e) => {
    if (startY == null) return;
    dy = Math.max(0, e.touches[0].clientY - startY);
    panel.style.setProperty('transform', `translateY(${dy}px)`);
  }, { passive: true });
  const end = () => {
    if (startY == null) return;
    startY = null;
    panel.classList.remove('dragging');
    if (dy > 70) closeSheet();
    else panel.style.removeProperty('transform');
  };
  grip.addEventListener('touchend', end);
  grip.addEventListener('touchcancel', () => { // interrupted (e.g. a call): snap back, don't close
    startY = null;
    panel.classList.remove('dragging');
    panel.style.removeProperty('transform');
  });
}

// Wrap a button's action so tapping it twice can't run it twice.
// The button is disabled until the action finishes.
export function once(action) {
  let running = false;
  return async (e) => {
    if (running) return;
    running = true;
    const btn = e?.currentTarget;
    if (btn) btn.disabled = true;
    try { await action(e); } finally {
      running = false;
      if (btn && btn.isConnected) btn.disabled = false;
    }
  };
}

/* ------------------------------------------------------------------
   Toast: a short message at the bottom of the screen
   ------------------------------------------------------------------ */
let toastTimer;
export function toast(message, { error = false } = {}) {
  const t = document.getElementById('toast');
  t.textContent = message;
  t.classList.toggle('error', error);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), error ? 6000 : 2800);
}

/* ------------------------------------------------------------------
   Small controls
   ------------------------------------------------------------------ */

// Coloured circle with the category's emoji
export function bubble(cat, size = '') {
  return el('span', { class: 'bubble ' + size, style: { '--cat': `var(--c${cat?.slot || 0})` }, 'aria-hidden': 'true', text: cat?.emoji || '•' });
}

// A row of buttons where one is selected, e.g. [Auto] [Light] [Dark]
export function segmented(options, value, onPick) {
  const wrap = el('div', { class: 'segmented', role: 'radiogroup' });
  const draw = (current) => {
    fill(wrap, options.map((o) => el('button', {
      class: 'seg' + (o.value === current ? ' on' : ''), role: 'radio', 'aria-checked': String(o.value === current),
      onclick: () => { draw(o.value); onPick(o.value); },
    }, o.label)));
  };
  draw(value);
  return wrap;
}

export function field(label, control, hint) {
  return el('label', { class: 'field' },
    el('span', { class: 'field-label', text: label }),
    control,
    hint ? el('span', { class: 'field-hint', text: hint }) : null);
}

// A full-width list of options inside a sheet, with a check on the chosen one
export function optionList(items, selected, onPick) {
  return el('div', { class: 'option-list' }, items.map((it) => el('button', {
    class: 'option' + (it.value === selected ? ' on' : ''),
    onclick: () => onPick(it.value),
  }, it.lead || null, el('span', { class: 'option-text', text: it.label }), it.value === selected ? icon('check') : null)));
}

// Grid of category buttons (used when changing a transaction's category)
export function categoryGrid(selectedId, onPick) {
  return el('div', { class: 'cat-grid' }, store.categories.map((c) => el('button', {
    class: 'cat-choice' + (c.id === selectedId ? ' on' : ''),
    style: { '--cat': `var(--c${c.slot || 0})` },
    'aria-pressed': String(c.id === selectedId),
    onclick: () => onPick(c.id),
  }, bubble(c, 'small'), el('span', { text: c.name }))));
}

export function confirmSheet({ title, message, confirmLabel, danger = false }) {
  return new Promise((resolve) => {
    let decided = false;
    const body = el('div', {},
      el('p', { class: 'sheet-text', text: message }),
      el('div', { class: 'btn-row' },
        el('button', { class: 'btn', onclick: () => { decided = true; closeSheet().then(() => resolve(false)); } }, 'Cancel'),
        el('button', { class: 'btn ' + (danger ? 'btn-danger' : 'btn-primary'), onclick: () => { decided = true; closeSheet().then(() => resolve(true)); } }, confirmLabel)));
    openSheet(title, body, { onClose: () => { if (!decided) resolve(false); } });
  });
}

export const typeLabel = (type) => ({ chequing: 'Chequing', savings: 'Savings', credit: 'Credit card' }[type] || 'Account');
