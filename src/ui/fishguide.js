// Fish guide tab (Spearfishing mode): the regulated fish, with size and bag limits,
// seasons, eating reputation and notes. Search, family chips and quick filters.
import { FISH, FAMILIES, RULES, RULES_CHECKED } from '../spear/fish.js';
import PHOTOS from '../spear/fish-photos.json';
import { safeUrl } from '../format.js';

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

function chip(label, { color } = {}) {
  const b = el('button', 'fish-chip', label);
  b.type = 'button';
  b.setAttribute('aria-pressed', 'false');
  if (color) b.style.setProperty('--fam', color);
  return b;
}
const pressed = (b) => b.getAttribute('aria-pressed') === 'true';
const press = (b, on) => b.setAttribute('aria-pressed', String(on));

// Today in Hawaii as 'MM-DD'.
const todayMmDd = () => new Date(Date.now() - 10 * 3600000).toISOString().slice(5, 10);
// Closed ranges may wrap the new year (Dec 1 to Mar 31).
function isClosed(fish, mmdd = todayMmDd()) {
  if (!fish.closed) return false;
  const [from, to] = fish.closed;
  return from <= to ? mmdd >= from && mmdd <= to : mmdd >= from || mmdd <= to;
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const mmddText = (s) => `${MONTHS[Number(s.slice(0, 2)) - 1]} ${Number(s.slice(3))}`;
const rangeText = (f) => `${mmddText(f.closed[0])}–${mmddText(f.closed[1])}`;

// Search ignores ʻokina, macrons and case: "ahi" finds "ʻAhi", "opakapaka" finds "ʻŌpakapaka".
const fold = (s) =>
  String(s)
    .normalize('NFKD')
    .replace(/[̀-ͯʻ‘’']/g, '')
    .toLowerCase();

const inatUrl = (f) => `https://www.inaturalist.org/taxa/search?q=${encodeURIComponent(f.scientific)}`;

function stars(n) {
  const s = el('span', 'fish-stars');
  s.setAttribute('aria-label', `${n} out of 5`);
  s.textContent = '★'.repeat(n) + '☆'.repeat(5 - n);
  return s;
}

function stat(label, value, className) {
  const d = el('div', `fish-stat ${className || ''}`);
  d.append(el('span', 'fish-stat-label', label), el('span', 'fish-stat-value', value));
  return d;
}

function link(text, href) {
  const a = el('a', null, text);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

function card(f) {
  const fam = FAMILIES[f.family];
  const c = el('article', 'fish-card');
  c.style.setProperty('--fam', fam.color);

  const photo = PHOTOS[f.id];
  const src = photo && safeUrl(photo.url);
  if (src) {
    const fig = el('figure', 'fish-photo');
    const img = el('img');
    img.src = src;
    img.alt = `${f.english} (${f.scientific})`;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.referrerPolicy = 'no-referrer';
    // CORS request so the offline cache can keep a normal (not opaque) copy.
    img.crossOrigin = 'anonymous';
    img.addEventListener('error', () => fig.replaceChildren(el('span', 'fish-nophoto', 'Photo unavailable offline')));
    fig.append(img);
    c.append(fig);
  } else {
    const ph = el('div', 'fish-photo fish-nophoto');
    ph.append('No free photo · ', link('See photos ↗', inatUrl(f)));
    c.append(ph);
  }

  const body = el('div', 'fish-body');
  const head = el('div', 'fish-head');
  head.append(el('h2', 'fish-name', f.hawaiian), el('span', 'fish-family', fam.label));
  const sub = el('p', 'fish-sub');
  sub.append(`${f.english} · `, el('i', null, f.scientific));
  body.append(head, sub);

  const closed = isClosed(f);
  const stats = el('div', 'fish-stats');
  stats.append(
    stat('Min size', f.min),
    stat('Daily bag', f.bag),
    stat('Season', closed ? `Closed now · ${rangeText(f)}` : f.closed ? `Open now · closes ${rangeText(f)}` : 'Open all year', closed ? 'is-closed' : 'is-open'),
  );
  body.append(stats);

  // The group's favorite: fish tacos.
  if (f.taco) {
    const t = el('p', 'fish-taco');
    t.append(el('span', 'fish-taco-pill', 'Fish taco pick'), f.taco);
    body.append(t);
  }

  const eat = el('div', 'fish-eat');
  eat.append(el('strong', null, 'Eating '), stars(f.eat));
  if (f.offshore) eat.append(el('span', 'fish-tag', 'Boat fish'));
  eat.append(link('Photos ↗', inatUrl(f)));
  body.append(eat);

  const p1 = el('p', 'fish-text');
  p1.append(el('strong', null, 'Male/female: '), f.sexes);
  const p2 = el('p', 'fish-text');
  p2.append(el('strong', null, 'Local take: '), f.take);
  body.append(p1, p2);

  if (src) {
    const credit = el('p', 'fish-credit');
    credit.append('Photo: ', photo.page ? link(`${photo.credit} · ${photo.license}`, photo.page) : `${photo.credit} · ${photo.license}`);
    body.append(credit);
  }
  c.append(body);
  return c;
}

export function createFishGuidePanel() {
  const panel = el('section', 'tab-panel fishguide');
  panel.dataset.tab = 'fish';
  panel.hidden = true;
  const inner = el('div', 'plan-inner fish-inner');

  inner.append(
    el('h1', 'plan-heading', 'Fish guide'),
    el('p', 'fish-intro', `${FISH.length} fish. Rules checked against Hawaiʻi DAR on ${RULES_CHECKED}; sizes are fork length unless noted. Check current rules before you go.`),
  );

  // Rules, folded away
  const rules = el('div', 'fish-rules');
  for (const r of RULES) {
    const d = el('details', 'fish-rule');
    d.append(el('summary', null, r.title));
    const ul = el('ul');
    for (const t of r.items) ul.append(el('li', null, t));
    d.append(ul);
    rules.append(d);
  }
  inner.append(rules);

  // Controls
  const controls = el('div', 'fish-controls');
  const search = el('input', 'fish-search');
  search.type = 'search';
  search.placeholder = 'Search: uhu, kala, goatfish…';
  search.setAttribute('aria-label', 'Search fish');

  const quick = el('div', 'fish-chips');
  const openNow = chip('Open today');
  const shore = chip('Shore dive fish');
  const taco = chip('Fish taco picks');
  taco.classList.add('fish-chip-taco');
  const tasty = chip('Eating ★★★★+');
  quick.append(taco, openNow, shore, tasty);

  const famRow = el('div', 'fish-chips');
  const famChips = new Map();
  for (const [key, fam] of Object.entries(FAMILIES)) {
    if (!FISH.some((f) => f.family === key)) continue;
    const b = chip(fam.label, { color: fam.color });
    b.classList.add('fish-chip-family');
    famChips.set(key, b);
    famRow.append(b);
  }

  const bar = el('div', 'fish-bar');
  const count = el('span', 'fish-count');
  const sortSel = el('select', 'fish-sort');
  sortSel.setAttribute('aria-label', 'Sort');
  for (const [v, t] of [['family', 'Sort: family'], ['name', 'Sort: name'], ['eat', 'Sort: eating']]) {
    const o = el('option', null, t);
    o.value = v;
    sortSel.append(o);
  }
  const reset = el('button', 'link-button', 'Reset');
  reset.type = 'button';
  bar.append(count, reset, sortSel);

  controls.append(search, quick, famRow, bar);
  inner.append(controls);

  const list = el('div', 'fish-list');
  const cards = FISH.map((f, i) => ({ f, i, node: card(f), text: fold([f.hawaiian, f.english, f.scientific, FAMILIES[f.family].label, f.taco ? 'taco tacos' : ''].join(' ')) }));
  const empty = el('p', 'cond-ok fish-empty', 'No fish match. Try fewer filters.');
  inner.append(list, empty);

  function apply() {
    const q = fold(search.value.trim());
    const fams = [...famChips].filter(([, b]) => pressed(b)).map(([k]) => k);
    let shown = 0;
    for (const c of cards) {
      const ok =
        (!q || c.text.includes(q)) &&
        (!fams.length || fams.includes(c.f.family)) &&
        (!pressed(openNow) || !isClosed(c.f)) &&
        (!pressed(shore) || !c.f.offshore) &&
        (!pressed(tasty) || c.f.eat >= 4) &&
        (!pressed(taco) || Boolean(c.f.taco));
      c.node.hidden = !ok;
      if (ok) shown++;
    }
    count.textContent = shown === FISH.length ? `All ${FISH.length} fish` : `${shown} of ${FISH.length} fish`;
    empty.hidden = shown > 0;
    reset.hidden = shown === FISH.length && !q;
  }

  function sort() {
    const by = sortSel.value;
    const famOrder = Object.keys(FAMILIES);
    const sorted = [...cards].sort((a, b) =>
      by === 'name'
        ? fold(a.f.hawaiian).localeCompare(fold(b.f.hawaiian))
        : by === 'eat'
          ? b.f.eat - a.f.eat || a.i - b.i
          : famOrder.indexOf(a.f.family) - famOrder.indexOf(b.f.family) || a.i - b.i,
    );
    list.replaceChildren(...sorted.map((c) => c.node));
  }

  for (const b of [taco, openNow, shore, tasty, ...famChips.values()]) {
    b.addEventListener('click', () => {
      press(b, !pressed(b));
      apply();
    });
  }
  search.addEventListener('input', apply);
  sortSel.addEventListener('change', sort);
  reset.addEventListener('click', () => {
    search.value = '';
    for (const b of [taco, openNow, shore, tasty, ...famChips.values()]) press(b, false);
    apply();
  });

  sort();
  apply();
  panel.append(inner);
  document.body.append(panel);
  return { panel };
}
