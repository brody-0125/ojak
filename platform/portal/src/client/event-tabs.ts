import { need } from './dom';

// Keep the original section URLs and all four sections readable without JavaScript.
const strip = need('[data-event-tabs]');
const tabs = [...strip.querySelectorAll('a')];
const panels = tabs.map((tab) => need(tab.hash));
strip.setAttribute('role', 'tablist');

function select(tab: HTMLAnchorElement) {
  tabs.forEach((item, i) => {
    const selected = item === tab;
    item.setAttribute('aria-selected', String(selected));
    item.tabIndex = selected ? 0 : -1;
    panels[i].hidden = !selected;
  });
}

function restore() {
  const target = tabs.find((tab) => tab.hash === location.hash);
  const previous = panels.find((panel) => panel.contains(document.activeElement));
  select(target ?? tabs[0]);
  if (previous?.hidden || strip.contains(document.activeElement)) (target ?? tabs[0]).focus({ preventScroll: true });
}

tabs.forEach((tab, i) => {
  const panel = panels[i];
  tab.setAttribute('role', 'tab');
  tab.setAttribute('aria-controls', panel.id);
  panel.setAttribute('role', 'tabpanel');
  panel.setAttribute('aria-labelledby', tab.id);
  panel.tabIndex = 0;
  tab.addEventListener('click', (e) => {
    if (e.ctrlKey || e.altKey || e.shiftKey || e.metaKey || e.button !== 0) return;
    e.preventDefault();
    if (location.hash !== tab.hash) history.pushState(null, '', tab.hash);
    select(tab);
    tab.focus({ preventScroll: true });
    // Switching from a long, scrolled panel should reveal the start of the next one.
    if (panel.getBoundingClientRect().top < strip.getBoundingClientRect().bottom) {
      panel.scrollIntoView({ block: 'start' });
    }
  });
  tab.addEventListener('keydown', (e) => {
    const next: Record<string, number> = {
      Home: 0,
      End: tabs.length - 1,
      ArrowRight: (i + 1) % tabs.length,
      ArrowLeft: (i + tabs.length - 1) % tabs.length,
    };
    if (e.key === ' ') {
      e.preventDefault();
      tab.click();
    } else if (Object.hasOwn(next, e.key)) {
      e.preventDefault();
      tabs[next[e.key]].focus();
    }
  });
});
window.addEventListener('hashchange', restore);
window.addEventListener('popstate', restore);
restore();
