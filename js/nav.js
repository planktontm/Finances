// nav.js — Switching between the tabs at the bottom of the screen.
// Screens register themselves here (see app.js), so any screen can send
// you to another one — e.g. after an import, to your transactions.

const screens = {};
let current = null;

export function register(id, title, module) {
  screens[id] = { title, module };
}

export function go(id, options = {}) {
  current = id;
  document.querySelectorAll('.tab').forEach((b) => {
    b.classList.toggle('on', b.dataset.tab === id);
    b.setAttribute('aria-current', b.dataset.tab === id ? 'page' : 'false');
  });
  document.getElementById('title').textContent = screens[id].title;
  window.scrollTo(0, 0);
  screens[id].module.render(document.getElementById('view'), options);
}

// Redraw the current screen without losing your scroll position
export function refresh() {
  const y = window.scrollY;
  screens[current].module.render(document.getElementById('view'), {});
  window.scrollTo(0, y);
}

export const currentScreen = () => current;
