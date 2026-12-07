// Site tabs: bottom bar on phones, top-right tabs on desktop.
// Each tab has its own link (#tab=plan); the map is the default and has no tab param.
// Spearfishing mode shows only the Map and the Fish guide.
import mapIcon from '../../icons/map.svg?raw';
import planIcon from '../../icons/calendar-event.svg?raw';
import whoIcon from '../../icons/users.svg?raw';
import stayIcon from '../../icons/bed.svg?raw';
import conditionsIcon from '../../icons/sun.svg?raw';
import fishIcon from '../../icons/fish.svg?raw';

export const TABS = [
  { id: 'map', label: 'Map', icon: mapIcon, modes: ['trip', 'spear'] },
  { id: 'plan', label: 'Plan', icon: planIcon, modes: ['trip'] },
  { id: 'who', label: "Who's in", icon: whoIcon, modes: ['trip'] },
  { id: 'stay', label: 'Stay', icon: stayIcon, modes: ['trip'] },
  { id: 'conditions', label: 'Conditions', icon: conditionsIcon, modes: ['trip'] },
  { id: 'fish', label: 'Fish guide', icon: fishIcon, modes: ['spear'] },
];

export function createTabs({ active, mode = 'trip', onChange }) {
  const nav = document.createElement('nav');
  nav.className = 'tabbar';
  nav.setAttribute('aria-label', 'Sections');
  const buttons = new Map();
  for (const tab of TABS) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tab';
    // Icons are our own bundled SVG files.
    b.innerHTML = `<span class="tab-icon" aria-hidden="true">${tab.icon}</span>`;
    b.append(document.createTextNode(tab.label));
    b.addEventListener('click', () => onChange(tab.id));
    buttons.set(tab.id, b);
    nav.append(b);
  }
  document.body.append(nav);

  let current = 'map';
  const allowed = (id) => TABS.some((t) => t.id === id && t.modes.includes(mode));

  function set(id) {
    const tab = allowed(id) ? id : 'map';
    current = tab;
    for (const [key, b] of buttons) {
      const on = key === tab;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page');
      else b.removeAttribute('aria-current');
    }
    for (const t of TABS) document.body.classList.toggle(`tab-${t.id}`, t.id === tab);
    for (const panel of document.querySelectorAll('.tab-panel')) panel.hidden = panel.dataset.tab !== tab;
    return tab;
  }

  // Shows the tabs of a mode. Returns the tab now showing (the map if the current
  // one isn't part of the new mode).
  function setMode(next) {
    mode = next;
    for (const t of TABS) buttons.get(t.id).hidden = !t.modes.includes(mode);
    return set(current);
  }

  setMode(mode);
  set(active);
  return {
    set,
    setMode,
    get current() {
      return current;
    },
  };
}
