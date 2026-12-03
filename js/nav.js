// nav.js — Switching between the tabs at the bottom of the screen.
// Screens register themselves here (see app.js), so any screen can send
// you to another one — e.g. after an import, to your transactions.
//
// "Drilling in": tapping a chart on the Overview opens Transactions showing
// just those transactions. Android's back gesture then returns you to the
// Overview where you were, and Transactions goes back to its own filters.

const screens = {};
let current = null;
// The drill-in you're in, if any: { id, from: screen you came from, to: screen
// you're on, y: scroll position, leaving: true once we've started going back }
let drill = null;
let lastDrillId = 0;

// Every back-history entry made during a drill-in is tagged with its ID
// (the bottom sheets in ui.js use this too), so old entries never confuse us.
export const drillId = () => drill?.id || null;

export function register(id, title, module) {
  screens[id] = { title, module };
}

export function go(id, options = {}) {
  // Tapping a tab while drilled in: step back out of the drill first (this
  // removes its entry from the back history), then go to that tab.
  if (options.fromTab && drill) {
    drill.from = id;
    drill.y = 0;
    if (!drill.leaving) { drill.leaving = true; history.back(); } // a quick double tap only steps back once
    return;
  }
  current = id;
  document.querySelectorAll('.tab').forEach((b) => {
    b.classList.toggle('on', b.dataset.tab === id);
    b.setAttribute('aria-current', b.dataset.tab === id ? 'page' : 'false');
  });
  document.getElementById('title').textContent = screens[id].title;
  window.scrollTo(0, 0);
  screens[id].module.render(document.getElementById('view'), options);
  if (options.restoreY) window.scrollTo(0, options.restoreY);
}

// Open another screen for a closer look (options go to that screen's render)
export function drillTo(id, options = {}) {
  if (drill) return;
  drill = { id: ++lastDrillId, from: current, to: id, y: window.scrollY };
  history.pushState({ drill: drill.id }, '');
  go(id, options);
}

// "Back to Overview": the same as the back gesture, but only once however
// fast you tap (a second history.back() would step out of the app)
export function exitDrill() {
  if (!drill || drill.leaving) return;
  drill.leaving = true;
  history.back();
}

// Back gesture: leave the drill when we land on an entry that isn't part of
// it. (Closing a bottom sheet also fires this; then the entry we land on
// still carries this drill's ID, so we stay put.)
window.addEventListener('popstate', (e) => {
  if (!drill || e.state?.drill === drill.id) return;
  const { from, to, y } = drill;
  drill = null;
  screens[to].module.leaveDrill?.();
  go(from, { restoreY: y });
});

// Redraw the current screen without losing your scroll position
export function refresh() {
  const y = window.scrollY;
  screens[current].module.render(document.getElementById('view'), { refresh: true });
  window.scrollTo(0, y);
}

export const currentScreen = () => current;
