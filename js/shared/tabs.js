// Side tabs: each .side-tab (role="tab") names its pane with aria-controls. A click, or up / down on the focused tab,
// opens that pane; only the open tab is in the tab order.
//
// The design system's js/tabs.js (its sideTabs), copied in. One change: onPick(tab) is called when a person opens a
// tab (a click or the arrows), not when the page does (the returned pick), so the page can follow the person's choice.
//   import { sideTabs } from './shared/tabs.js';  const pick = sideTabs(panel, tab => ...);  pick(tab)
export function sideTabs(panel, onPick = () => {}) {
  const tabs = [...panel.querySelectorAll('.side-tabs [role="tab"]')];
  // the window keeps at least the tabs' height (style.css), so none hangs below a short pane
  panel.style.setProperty('--side-tab-count', tabs.length);
  if (!tabs.length) return () => {};
  const pick = (tab, focus = false) => {
    for (const t of tabs) {
      const on = t === tab;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
      const pane = document.getElementById(t.getAttribute('aria-controls'));
      if (pane) pane.hidden = !on;
    }
    if (focus) tab.focus();
  };
  const choose = tab => { pick(tab, true); onPick(tab); };
  for (const tab of tabs) {
    tab.addEventListener('click', () => choose(tab));
    tab.addEventListener('keydown', e => {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      e.stopPropagation(); // the page's arrow keys step through the rooms; these are the tabs'
      choose(tabs[(tabs.indexOf(tab) + step + tabs.length) % tabs.length]);
    });
  }
  pick(tabs.find(t => t.getAttribute('aria-selected') === 'true') ?? tabs[0]);
  return pick;
}
