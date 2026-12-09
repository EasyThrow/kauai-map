import { createMap } from './map.js';
import { loadSpots, loadPlanRows, loadStayRows, loadInterestRows, loadSpearRows } from './data.js';
import { addPinImages, addSpotLayers, setSpots, wireSpotClicks } from './pins.js';
import { readHash, writeHash, onHashChange } from './hash.js';
import { createSheet } from './ui/sheet.js';
import { wireTooltip } from './ui/tooltip.js';
import { createFilters, FILTER_KEYS } from './ui/filters.js';
import { createList } from './ui/list.js';
import { createSuggest } from './ui/suggest.js';
import { createTabs } from './ui/tabs.js';
import { createPlanPanel } from './ui/plan.js';
import { createWhosInPanel } from './ui/whosin.js';
import { createStayPanel, parseStay } from './ui/stay.js';
import { createConditionsPanel } from './ui/conditions.js';
import { interestBlock } from './ui/interest.js';
import { createInterestStore } from './interest.js';
import { SUGGEST_FORM_URL, INTEREST_FORM_URL } from './config.js';
import { validateSpots, logReport } from './validate.js';
import { parsePlan, tripSummary, nowEpoch, formatDate } from './plan.js';
import { createDebugPanel } from './ui/debug.js';
import { createFishGuidePanel } from './ui/fishguide.js';
import { parseSpear } from './spear/data.js';
import { createSpearMode } from './spear/mode.js';
import { createAddSpot } from './spear/addspot.js';
import fishIcon from '../icons/fish.svg?raw';

// ?debug=1 shows every row (skipped ones in red), dashed unverified pins and a checks panel.
const DEBUG = new URLSearchParams(location.search).get('debug') === '1';

// Zoom at which clusters have broken apart, so a deep-linked pin is visible.
const SPOT_ZOOM = 15;
const DESKTOP = window.matchMedia('(min-width: 900px)');
const SIDEBAR_SPACE = 344; // desktop list width + gap, kept clear on the map

const map = createMap('map');

// Exposed only for local debugging in the browser console.
if (import.meta.env.DEV) window.__map = map;

// Start downloading the Sheet tabs right away, alongside the map style.
const dataReady = Promise.all([loadSpots(), loadPlanRows(), loadStayRows(), loadInterestRows()]);
// Spearfishing spots (their own Sheet tab), loaded alongside so the mode works offline too.
const spearReady = loadSpearRows()
  .then(({ rows }) => parseSpear(rows))
  .then((result) => {
    for (const w of result.warnings) console.info(`${w.label} row ${w.row}: ${w.msg}`);
    return result;
  })
  .catch((err) => {
    console.warn('Spearfishing spots unavailable', err);
    return { spots: [], warnings: [] };
  });

// Spots people can say they're in for (not the house or the grocery store).
const INTEREST_SKIP = new Set(['home', 'essentials']);

// Tabs and the plan panel exist from the start; the map stays rendered underneath.
const planPanel = createPlanPanel({ onShowSpot: (id) => showSpotFromPlan?.(id) });
const whosInPanel = createWhosInPanel({ onShowSpot: (id) => showSpotFromPlan?.(id) });
const stayPanel = createStayPanel();
const conditionsPanel = createConditionsPanel();
// Forecast places: the home base (from the Sheet) and the north shore, which often has
// different weather. Island-wide fallback until the Sheet loads.
const NORTH_SHORE = { key: 'north', label: 'North shore', lat: 22.2, lng: -159.5 };
conditionsPanel.setPlaces([{ key: 'island', label: 'Lihue', lat: 21.97, lng: -159.37 }, NORTH_SHORE]);
if (readHash().tab === 'conditions') conditionsPanel.show();

// Offline support (built site only; it would get in the way of live reloading in dev).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch((err) => console.warn('Offline support unavailable', err)));
}
let showSpotFromPlan = null;
let onTabShown = () => {};
let applyMapMode = () => {};

// --- Spearfishing mode ------------------------------------------------------------------
// Anyone can switch it on or off. Remembered on this device, and in the link (#mode=spear)
// so a shared spearfishing link opens in the right mode.
const MODE_KEY = 'kauai-map:mode';
const TRIP_TABS = ['plan', 'who', 'stay', 'conditions'];
function modeFromHash(h, fallback) {
  if (h.mode) return h.mode === 'spear' ? 'spear' : 'trip';
  if (h.spot || TRIP_TABS.includes(h.tab)) return 'trip';
  return fallback;
}
let savedMode = 'trip';
try {
  savedMode = localStorage.getItem(MODE_KEY) === 'spear' ? 'spear' : 'trip';
} catch {
  /* private mode: start in trip mode */
}
let mode = modeFromHash(readHash(), savedMode);
document.body.classList.toggle('spear', mode === 'spear');

createFishGuidePanel();
const tabs = createTabs({ active: readHash().tab, mode, onChange: (id) => setTab(id) });

const modeToggle = document.createElement('button');
modeToggle.type = 'button';
modeToggle.className = 'mode-toggle';
modeToggle.setAttribute('role', 'switch');
// Icon is our own bundled SVG file.
modeToggle.innerHTML = `<span class="mode-toggle-icon" aria-hidden="true">${fishIcon}</span><span class="mode-toggle-label">Spearfishing mode</span><span class="mode-toggle-track" aria-hidden="true"><span></span></span>`;
modeToggle.addEventListener('click', () => setMode(mode === 'spear' ? 'trip' : 'spear'));
document.body.append(modeToggle);

function setMode(next, { updateHash = true } = {}) {
  mode = next;
  document.body.classList.toggle('spear', next === 'spear');
  modeToggle.setAttribute('aria-checked', String(next === 'spear'));
  try {
    localStorage.setItem(MODE_KEY, next);
  } catch {
    /* fine */
  }
  const tab = tabs.setMode(next);
  if (updateHash) writeHash({ mode: next === 'spear' ? 'spear' : null, tab: tab === 'map' ? null : tab, spot: null, spear: null, event: null });
  onTabShown(tab);
  applyMapMode(next);
}
modeToggle.setAttribute('aria-checked', String(mode === 'spear'));

function setTab(id, { updateHash = true } = {}) {
  const tab = tabs.set(id);
  if (updateHash) writeHash({ tab: tab === 'map' ? null : tab, ...(tab !== 'map' ? { spot: null, spear: null } : { event: null }) });
  onTabShown(tab);
  if (tab === 'conditions') conditionsPanel.show();
}

// Filters from the URL (#cats=beach,hike); all on when absent.
function activeFromHash() {
  const { cats } = readHash();
  if (!cats) return new Set(FILTER_KEYS);
  return new Set(cats.filter((c) => FILTER_KEYS.includes(c)));
}

const isVisible = (spot, active, daySpots) =>
  spot.skipped ||
  spot.primary === 'home' ||
  (spot.categories.some((c) => active.has(c)) && (!daySpots || daySpots.has(spot.id)));

// Spots + plan, checked and cross-linked. Doesn't need the map, so the Plan tab works
// even if the map is slow or can't start.
const prepared = dataReady.then(([{ spots, source }, planTab, stayTab, interestTab]) => {
  if ([source, planTab.source, stayTab.source, interestTab.source].includes('saved')) showNote('Showing saved data');
  const report = validateSpots(spots);
  logReport(report);

  // Debug view also draws skipped rows that have usable coordinates.
  const placeable = DEBUG
    ? [
        ...report.valid,
        ...report.skipped
          .map(({ spot }) => ({ ...spot, skipped: true }))
          .filter((s) => s.lat != null && s.lng != null && s.id),
      ]
    : report.valid;
  const spotsById = new Map();
  for (const s of placeable) if (!spotsById.has(s.id)) spotsById.set(s.id, s);

  const { events, warnings: planWarnings } = parsePlan(planTab.rows, spotsById);
  if (planWarnings.length) {
    console.groupCollapsed(`Plan: ${planWarnings.length} note${planWarnings.length === 1 ? '' : 's'}`);
    for (const w of planWarnings) console.info(`Plan row ${w.row} (${w.label}): ${w.msg}`);
    console.groupEnd();
  }
  const trip = tripSummary(events, nowEpoch());
  // Which spots each day visits, and which plan items each spot is in.
  const spotsByDay = new Map();
  const plannedBySpot = new Map();
  for (const e of events) {
    if (!e.spotId) continue;
    const n = String(trip.dayNumber(e.date));
    if (!spotsByDay.has(n)) spotsByDay.set(n, { set: new Set(), date: e.date });
    spotsByDay.get(n).set.add(e.spotId);
    if (!plannedBySpot.has(e.spotId)) plannedBySpot.set(e.spotId, []);
    plannedBySpot.get(e.spotId).push({ event: e, dayNumber: Number(n) });
  }
  const dayOptions = [...spotsByDay.entries()]
    .sort((a, b) => Number(a[0]) - Number(b[0]))
    .map(([n, { date }]) => ({ value: n, label: `Day ${n} · ${formatDate(date)}` }));

  planPanel.render({ events, spotsById, now: nowEpoch(), highlightId: readHash().event });
  if (readHash().tab === 'plan') {
    if (readHash().event) planPanel.scrollToEvent(readHash().event);
    else planPanel.scrollToToday();
  }
  // The countdown and "Up next" follow the clock.
  setInterval(() => document.body.classList.contains('tab-plan') && planPanel.refresh(nowEpoch()), 60000);

  // Conditions: forecast for the home base area when the Sheet has one.
  const home = [...spotsById.values()].find((s) => s.primary === 'home' && !s.skipped);
  if (home) conditionsPanel.setPlaces([{ key: 'home', label: 'Home base', lat: home.lat, lng: home.lng }, NORTH_SHORE]);

  // Stay
  const stay = parseStay(stayTab.rows);
  stayPanel.render(stay.places);

  // Who's in
  const interestable = new Map([...spotsById].filter(([, s]) => !INTEREST_SKIP.has(s.primary) && !s.skipped));
  const interest = createInterestStore({
    formUrl: INTEREST_FORM_URL,
    spotsById: interestable,
    rows: interestTab.rows,
    onChange: () => whosInPanel.refresh(),
  });
  whosInPanel.render({ store: interest, spotsById: interestable, plannedBySpot });

  const sideWarnings = [...stay.warnings, ...interest.warnings];
  for (const w of sideWarnings) console.info(`${w.label} row ${w.row}: ${w.msg}`);
  const otherWarnings = [
    ...planWarnings.map((w) => ({ ...w, label: `Plan: ${w.label}` })),
    ...sideWarnings,
  ];

  return { report, placeable, spotsById, events, otherWarnings, spotsByDay, plannedBySpot, dayOptions, interest, interestable };
});

// The Who's in tab re-reads the Sheet when opened (at most once a minute), so new
// picks from friends show without reloading the page.
let interestFetchedAt = Date.now();
async function refreshInterest() {
  if (Date.now() - interestFetchedAt < 60000) return;
  interestFetchedAt = Date.now();
  const [{ interest }, tab] = await Promise.all([prepared, loadInterestRows({ saved: false })]);
  if (tab.source === 'live') interest.update(tab.rows);
}
prepared.catch((err) => {
  console.error(err);
  showNote('Trip data could not be loaded. Try refreshing.');
});

map.on('load', async () => {
  try {
    const [{ report, placeable, spotsById, events, otherWarnings, spotsByDay, plannedBySpot, dayOptions, interest, interestable }] =
      await Promise.all([prepared, addPinImages(map)]);

    // --- Map ------------------------------------------------------------------------
    let active = activeFromHash();
    let day = spotsByDay.has(readHash().day) ? readHash().day : null;
    const daySpots = () => (day ? spotsByDay.get(day)?.set : null);
    let visible = placeable.filter((s) => isVisible(s, active, daySpots()));
    addSpotLayers(map, visible, { debug: DEBUG });

    const sheet = createSheet({ onClose: () => writeHash({ spot: null, spear: null }) });

    function select(id, { zoomIn = false, animate = true } = {}) {
      const spot = spotsById.get(id);
      if (!spot) return;
      sheet.open(spot, {
        planned: plannedBySpot.get(id) || [],
        onPlanEvent: (eventId) => {
          setTab('plan');
          writeHash({ event: eventId });
          planPanel.scrollToEvent(eventId);
        },
        interest: interestable.has(id) ? () => interestBlock(id, interest, { compact: true }) : null,
      });
      writeHash({ spot: id });
      const { bottom, right } = sheet.obscured();
      const move = {
        center: [spot.lng, spot.lat],
        zoom: zoomIn ? Math.max(map.getZoom(), SPOT_ZOOM) : map.getZoom(),
        // Shift the pin into the part of the map the sheet doesn't cover.
        offset: [-right / 2, -bottom / 2],
      };
      // jumpTo ignores offset, so an instant move is a zero-length easeTo.
      map.easeTo({ ...move, duration: animate ? 600 : 0 });
    }

    const list = createList({
      onPick: (id) => select(id, { zoomIn: true }),
      onToggle: (open) => {
        // Desktop: keep the sidebar's strip of map clear. Phone: drawer replaces the sheet.
        if (DESKTOP.matches) map.easeTo({ padding: { left: open ? SIDEBAR_SPACE : 0 }, duration: 300 });
        else if (open) sheet.hide();
      },
    });

    function applyFilters({ updateHash = true } = {}) {
      visible = placeable.filter((s) => isVisible(s, active, daySpots()));
      setSpots(map, visible);
      list.render(visible, active);
      if (sheet.currentId && !visible.some((s) => s.id === sheet.currentId)) sheet.hide();
      if (updateHash) writeHash({ cats: active.size === FILTER_KEYS.length ? null : [...active], day });
    }

    const filters = createFilters({
      active: new Set(active),
      onChange: (next) => {
        active = next;
        applyFilters();
      },
      days: dayOptions,
      day,
      onDayChange: (next) => {
        day = next;
        applyFilters();
      },
    });
    list.render(visible, active);

    const suggest = createSuggest(map, {
      formUrl: SUGGEST_FORM_URL,
      enabled: () => mode !== 'spear',
      onStart: () => {
        sheet.hide();
        if (!DESKTOP.matches) list.setOpen(false);
      },
    });

    wireSpotClicks(map, {
      onSpot: (id) => select(id),
      onEmpty: () => sheet.hide(),
      // Spearfishing mode handles its own taps.
      isBusy: () => suggest.isBusy() || mode === 'spear',
    });
    wireTooltip(map, spotsById);
    if (DEBUG) {
      createDebugPanel({
        report: {
          ...report,
          warnings: [
            ...report.warnings,
            ...otherWarnings.map((w) => ({ ...w, id: null, level: 'warn' })),
          ],
        },
        onPick: (id) => select(id, { zoomIn: true }),
      });
    }

    // "Show on map" from a plan card: make sure the pin isn't filtered out, then open it.
    showSpotFromPlan = (id) => {
      if (!visible.some((s) => s.id === id)) {
        active = new Set(FILTER_KEYS);
        day = null;
        filters.set(active);
        filters.setDay(null);
        applyFilters();
      }
      setTab('map');
      select(id, { zoomIn: true });
    };

    // Leaving the map closes its panels; the desktop list sidebar comes back with it.
    onTabShown = (tab) => {
      if (tab !== 'map') {
        sheet.hide({ silent: true });
        if (!DESKTOP.matches) list.setOpen(false);
      } else map.resize();
      if (tab === 'who') refreshInterest().catch((err) => console.warn("Who's in refresh failed", err));
      if (tab === 'plan') {
        planPanel.refresh(nowEpoch());
        if (!readHash().event) planPanel.scrollToToday();
      }
    };

    // Spearfishing mode: its layers replace the trip pins and filters.
    let addSpot = null;
    const spear = createSpearMode({
      map,
      sheet,
      onSelect: (id) => writeHash({ spear: id, spot: null }),
      isBusy: () => addSpot?.isBusy() ?? false,
    });
    // Long-press / right-click / "Add spot": copy a ready-made row for the Spearfishing tab.
    addSpot = createAddSpot(map, {
      enabled: () => mode === 'spear',
      mount: spear.toolbar,
      onStart: () => sheet.hide(),
    });
    spearReady.then(({ spots }) => spear.setSpots(spots));
    const TRIP_LAYERS = ['cluster', 'cluster-count', 'spot-pin', 'spot-skipped', 'spot-label'];
    let listWasOpen = list.isOpen;
    applyMapMode = (m) => {
      const on = m === 'spear';
      if (on === spear.enabled) return;
      for (const id of TRIP_LAYERS) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', on ? 'none' : 'visible');
      sheet.hide({ silent: true });
      suggest.reset();
      addSpot.reset();
      if (on) {
        listWasOpen = list.isOpen;
        if (list.isOpen) list.setOpen(false);
        spear.enable();
      } else {
        spear.disable();
        if (DESKTOP.matches && listWasOpen) list.setOpen(true);
      }
    };
    applyMapMode(mode);

    // Deep links: #spot=..., #cats=..., #day=3, #tab=plan&event=..., #mode=spear&spear=...
    const initial = readHash();
    if (mode === 'spear' && initial.spear) spearReady.then(() => spear.selectSpot(initial.spear, { fly: true }));
    if (mode === 'trip' && initial.tab === 'map' && initial.spot) select(initial.spot, { zoomIn: true, animate: false });
    onHashChange((h) => {
      const wanted = modeFromHash(h, mode);
      if (wanted !== mode) setMode(wanted, { updateHash: false });
      if (mode === 'spear') {
        if (document.body.classList.contains(`tab-${h.tab}`) === false) setTab(h.tab, { updateHash: false });
        if (h.spear && sheet.currentId !== `spear:${h.spear}`) spear.selectSpot(h.spear, { fly: true });
        return;
      }
      if (document.body.classList.contains(`tab-${h.tab}`) === false) setTab(h.tab, { updateHash: false });
      const fromHash = activeFromHash();
      const nextDay = spotsByDay.has(h.day) ? h.day : null;
      if ([...fromHash].join() !== [...active].join() || nextDay !== day) {
        active = fromHash;
        day = nextDay;
        filters.set(active);
        filters.setDay(day);
        applyFilters({ updateHash: false });
      }
      if (h.tab === 'plan' && h.event) planPanel.scrollToEvent(h.event);
      if (h.tab !== 'map') return;
      if (h.spot && h.spot !== sheet.currentId) select(h.spot, { zoomIn: true });
      else if (!h.spot) sheet.hide({ silent: true });
    });

    if (import.meta.env.DEV) Object.assign(window, { __spots: placeable, __events: events });
  } catch (err) {
    // Data problems are reported by `prepared`; this is a map-side failure.
    console.error(err);
  }
});

// Small status pill under the filter chips.
function showNote(text) {
  const note = document.createElement('div');
  note.className = 'data-note';
  note.setAttribute('role', 'status');
  note.textContent = text;
  (document.querySelector('.top-bar') || document.body).append(note);
}
