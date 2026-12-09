// Spearfishing mode on the map: rule zones, spots colored by today's conditions, a
// conditions badge for each side of the island, and the detail sheets for all three.
// main.js owns the toggle; this module only draws and handles taps.
import zones from './zones.json';
import {
  SIDES,
  SIDE_KEYS,
  sideSummary,
  rateSpot,
  loadSpearConditions,
  savedSpearConditions,
  CLARITY_TEXT,
  LEVEL_TEXT,
  LEVEL_COLOR,
} from './conditions.js';
import { makePinImage, RATIO } from '../pins.js';
import { el, linkButton, copyButton } from '../ui/sheet.js';
import { shareButton, siteLink } from '../share.js';
import { formatDrive, directionsUrl, appleMapsUrl, isApplePlatform, safeUrl } from '../format.js';

const APPLE = isApplePlatform();
const REFRESH_MS = 30 * 60000;
const PIN_SOURCE = 'spear-spots';
const ZONE_SOURCE = 'spear-zones';
const LAYERS = ['spear-zone-fill', 'spear-zone-line', 'spear-zone-dash', 'spear-pin', 'spear-label'];
const LEVELS = ['good', 'marginal', 'nogo', 'unknown'];
const ZONE_COLOR = { nogo: '#c8382c', restricted: '#d99a0b' };
const ZONE_LEVEL_TEXT = { nogo: 'No spearing', restricted: 'Rules apply' };
const TAP_SLOP = 10;
const PIN_OUTLINE = '#0b2f55';

const SOURCES = {
  surf: 'https://forecast.weather.gov/product.php?site=HFO&issuedby=HFO&product=SRF',
  tides: (id) => `https://tidesandcurrents.noaa.gov/noaatidepredictions.html?id=${id}`,
  rivers: 'https://waterdata.usgs.gov/state/Hawaii/',
  rules: 'https://dlnr.hawaii.gov/dar/fishing/fishing-regulations/',
};

// --- Helpers ---------------------------------------------------------------------------

// Ray casting; handles Polygon and MultiPolygon (holes included).
function inRing([x, y], ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
function inPolygon(pt, rings) {
  return inRing(pt, rings[0]) && !rings.slice(1).some((h) => inRing(pt, h));
}
const contains = (f, pt) => {
  const g = f.geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : [];
  return polys.some((p) => inPolygon(pt, p));
};
// Zones a spot is in, or within ~250 m of (a pin on the beach still means the water
// in front of it). Returns [{ zone, inside }].
const NEAR_M = 250;
export function zonesNear(lng, lat) {
  const ring = [];
  for (const r of [NEAR_M / 2, NEAR_M]) {
    for (let a = 0; a < 360; a += 30) {
      const t = (a * Math.PI) / 180;
      ring.push([lng + (r * Math.cos(t)) / (111320 * Math.cos((lat * Math.PI) / 180)), lat + (r * Math.sin(t)) / 111320]);
    }
  }
  const out = [];
  for (const z of zones.features) {
    if (contains(z, [lng, lat])) out.push({ zone: z, inside: true });
    else if (ring.some((pt) => contains(z, pt))) out.push({ zone: z, inside: false });
  }
  return out;
}

// "2026-12-06 15:12" -> "3:12 PM", with the weekday when it isn't today (Hawaii time).
const todayHst = () => new Date(Date.now() - 10 * 3600000).toISOString().slice(0, 10);
function tideTime(t) {
  const [d, hm] = t.split(' ');
  let [h, m] = hm.split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  h = h % 12 || 12;
  const clock = `${h}:${String(m).padStart(2, '0')} ${ap}`;
  if (d === todayHst()) return clock;
  const [y, mo, day] = d.split('-').map(Number);
  const wd = new Date(Date.UTC(y, mo - 1, day)).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  return `${wd} ${clock}`;
}
const clockOf = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Pacific/Honolulu' });

function pill(level, text) {
  const p = el('span', `spear-pill spear-${level || 'unknown'}`, text);
  return p;
}
function fact(label, value) {
  if (!value) return null;
  const row = el('div', 'spear-fact');
  row.append(el('span', 'spear-fact-label', label), el('span', 'spear-fact-value', value));
  return row;
}
function bullets(items, className) {
  if (!items.length) return null;
  const ul = el('ul', className);
  for (const t of items) ul.append(el('li', null, t));
  return ul;
}
const sourceLink = (label, href) => {
  const a = el('a', null, label);
  a.href = href;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
};
const windText = (w) =>
  w ? [w.dir, w.mph != null ? `${w.mph} mph` : '', w.relation ? `(${w.relation})` : ''].filter(Boolean).join(' ') : '';

// --- Module ------------------------------------------------------------------------------

export function createSpearMode({ map, sheet, onSelect, isBusy = () => false }) {
  let spots = [];
  let data = savedSpearConditions();
  let summaries = {};
  let enabled = false;
  let ready = false; // layers added
  let adding = null;
  let timer = null;
  let loading = null;
  let open = null; // { kind: 'spot' | 'side' | 'zone', id }
  const badges = new Map();

  // Legend + status, shown in the top bar instead of the filter chips.
  const legend = el('div', 'spear-legend');
  legend.setAttribute('aria-label', 'Spearfishing map key');
  const status = el('span', 'spear-status');
  const refreshBtn = el('button', 'spear-refresh', 'Refresh');
  refreshBtn.type = 'button';
  refreshBtn.addEventListener('click', () => refresh({ force: true }));
  legend.append(
    keyItem('good', 'Good'),
    keyItem('marginal', 'Marginal'),
    keyItem('nogo', 'No-go'),
    keyItem('zone-nogo', 'No spearing'),
    keyItem('zone-restricted', 'Rules apply'),
  );
  (document.querySelector('.top-bar') || document.body).append(legend);

  // Conditions for the four sides: a fixed strip, so it's readable at any zoom.
  const strip = el('div', 'side-strip');
  strip.setAttribute('aria-label', 'Conditions by side of the island');
  const stripHead = el('div', 'side-strip-head');
  stripHead.append(status, refreshBtn);
  const stripGrid = el('div', 'side-strip-grid');
  // Top row: status on the left, room for tools (Add spot) on the right.
  const stripTop = el('div', 'side-strip-top');
  const toolbar = el('div', 'side-strip-tools');
  stripTop.append(stripHead, toolbar);
  strip.append(stripTop, stripGrid);
  document.body.append(strip);

  function keyItem(kind, text) {
    const item = el('span', 'spear-key');
    item.append(el('span', `spear-swatch spear-swatch-${kind}`), document.createTextNode(text));
    return item;
  }

  function computeSummaries() {
    summaries = Object.fromEntries(SIDE_KEYS.map((k) => [k, sideSummary(k, data)]));
  }
  computeSummaries();

  const ratingFor = (spot) => rateSpot(spot, summaries[spot.side]);

  function spotGeoJSON() {
    return {
      type: 'FeatureCollection',
      features: spots.map((s, i) => ({
        type: 'Feature',
        id: i,
        geometry: { type: 'Point', coordinates: [s.lng, s.lat] },
        properties: { id: s.id, name: s.name, level: ratingFor(s).level || 'unknown', verified: s.verified },
      })),
    };
  }

  function addLayers() {
    adding ||= addLayersOnce();
    return adding;
  }
  async function addLayersOnce() {
    await Promise.all(
      // Dark blue outline: stands out against the green land as well as the sea.
      LEVELS.map(async (lv) => {
        const name = `spear-${lv}`;
        if (!map.hasImage(name)) map.addImage(name, await makePinImage({ color: LEVEL_COLOR[lv], icon: 'fish' }, { outline: PIN_OUTLINE }), { pixelRatio: RATIO });
      }),
    );
    // Zones sit under every pin.
    const below = map.getLayer('cluster') ? 'cluster' : undefined;
    map.addSource(ZONE_SOURCE, { type: 'geojson', data: zones });
    map.addLayer(
      {
        id: 'spear-zone-fill',
        type: 'fill',
        source: ZONE_SOURCE,
        layout: { visibility: 'none' },
        paint: {
          'fill-color': ['match', ['get', 'level'], 'nogo', ZONE_COLOR.nogo, ZONE_COLOR.restricted],
          'fill-opacity': ['match', ['get', 'level'], 'nogo', 0.32, 0.18],
        },
      },
      below,
    );
    // Solid outline: no spearing. Dashed: rules apply.
    map.addLayer(
      {
        id: 'spear-zone-line',
        type: 'line',
        source: ZONE_SOURCE,
        filter: ['==', ['get', 'level'], 'nogo'],
        layout: { visibility: 'none' },
        paint: { 'line-color': ZONE_COLOR.nogo, 'line-width': 2 },
      },
      below,
    );
    map.addLayer(
      {
        id: 'spear-zone-dash',
        type: 'line',
        source: ZONE_SOURCE,
        filter: ['!=', ['get', 'level'], 'nogo'],
        layout: { visibility: 'none' },
        paint: { 'line-color': ZONE_COLOR.restricted, 'line-width': 2, 'line-dasharray': [3, 2] },
      },
      below,
    );
    map.addSource(PIN_SOURCE, { type: 'geojson', data: spotGeoJSON(), promoteId: 'id' });
    map.addLayer({
      id: 'spear-pin',
      type: 'symbol',
      source: PIN_SOURCE,
      layout: {
        visibility: 'none',
        'icon-image': ['concat', 'spear-', ['get', 'level']],
        'icon-anchor': 'bottom',
        'icon-allow-overlap': true,
        'icon-ignore-placement': true,
      },
    });
    map.addLayer({
      id: 'spear-label',
      type: 'symbol',
      source: PIN_SOURCE,
      minzoom: 10.5,
      layout: {
        visibility: 'none',
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Bold'],
        'text-size': 12,
        'text-anchor': 'top',
        'text-offset': [0, 0.3],
        'text-max-width': 9,
        'text-optional': true,
      },
      paint: { 'text-color': '#10261d', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 },
    });

    for (const layer of ['spear-pin', 'spear-zone-fill']) {
      map.on('mouseenter', layer, () => enabled && (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', layer, () => (map.getCanvas().style.cursor = ''));
    }
    map.on('click', onMapClick);
    ready = true;
  }

  function onMapClick(e) {
    // Another tool (e.g. picking a spot to add) owns this tap.
    if (!enabled || isBusy()) return;
    const { x, y } = e.point;
    const box = [
      [x - TAP_SLOP, y - TAP_SLOP],
      [x + TAP_SLOP, y + TAP_SLOP],
    ];
    const [pin] = map.queryRenderedFeatures(box, { layers: ['spear-pin'] });
    if (pin) return selectSpot(pin.properties.id);
    const zone = map.queryRenderedFeatures(e.point, { layers: ['spear-zone-fill'] });
    // The smaller (pier) zone wins where zones overlap.
    const pick = zone.find((z) => z.properties.level === 'nogo') || zone[0];
    if (pick) return selectZone(pick.properties.id);
    open = null;
    sheet.hide();
  }

  // --- Side badges -------------------------------------------------------------------------

  function makeBadges() {
    for (const key of SIDE_KEYS) {
      const node = el('button', 'side-badge');
      node.type = 'button';
      node.addEventListener('click', () => selectSide(key));
      stripGrid.append(node);
      badges.set(key, { node });
    }
  }

  function renderBadges() {
    for (const [key, { node }] of badges) {
      const s = summaries[key];
      const { level } = rateSpot({ maxSurfFt: 3 }, s);
      node.className = `side-badge spear-${level || 'unknown'}`;
      node.setAttribute('aria-label', `${s.label} conditions`);
      const next = s.tide.next[0];
      const top = el('span', 'side-badge-top');
      top.append(el('span', 'side-badge-name', s.label.replace(/ (shore|side)$/, '')), el('span', 'side-badge-surf', s.surfToday ? `${s.surfToday} ft` : 'Surf ?'));
      node.replaceChildren(
        top,
        el(
          'span',
          'side-badge-tide',
          next ? `Tide ${s.tide.trend === 'rising' ? '↑' : '↓'} ${next.high ? 'high' : 'low'} ${tideTime(next.t)}` : 'Tide ?',
        ),
      );
    }
  }

  // --- Sheets --------------------------------------------------------------------------------

  function conditionsBlock(s, { compact = false } = {}) {
    const box = el('div', 'spear-cond');
    const rows = [
      fact('Surf today', s.surfToday ? `${s.surfToday} ft` : 'No forecast'),
      fact(
        'Tide',
        s.tide.next.length
          ? `${s.tide.trend === 'rising' ? 'Rising' : 'Falling'} · next ${s.tide.next[0].high ? 'high' : 'low'} ${tideTime(s.tide.next[0].t)}`
          : 'No prediction',
      ),
      fact('Wind', windText(s.wind)),
      fact('Weather', [s.weatherShort, s.rain != null ? `${s.rain}% rain` : ''].filter(Boolean).join(' · ')),
      fact('Water clarity', s.clarity.level ? CLARITY_TEXT[s.clarity.level] : 'No river reading'),
    ];
    box.append(...rows.filter(Boolean));
    if (!compact) {
      if (s.surfDays.length) {
        const table = el('table', 'cond-surf');
        const head = el('tr');
        const vals = el('tr');
        for (const d of s.surfDays) {
          head.append(el('th', null, d.day));
          vals.append(el('td', null, d.range ? `${d.range} ft` : '–'));
        }
        const thead = el('thead');
        thead.append(head);
        const tbody = el('tbody');
        tbody.append(vals);
        table.append(thead, tbody);
        box.append(el('h3', 'spear-h3', 'Surf forecast'), table);
      }
      if (s.tide.next.length) {
        box.append(el('h3', 'spear-h3', `Next tides (${s.tide.station})`));
        box.append(bullets(s.tide.next.map((t) => `${t.high ? 'High' : 'Low'} ${tideTime(t.t)} · ${t.ft.toFixed(1)} ft`), 'spear-list'));
      }
      if (s.clarity.readings.length) {
        box.append(el('h3', 'spear-h3', 'River flow (visibility clue)'));
        box.append(
          bullets(
            s.clarity.readings.map((r) => `${r.name}: ${r.ratio >= 10 ? Math.round(r.ratio) : r.ratio.toFixed(1)}× its usual flow`),
            'spear-list',
          ),
        );
      }
      box.append(
        el(
          'p',
          'cond-source',
          'There is no free live visibility report for Kauai. River flow is the best clue: brown runoff after rain clouds the water near stream mouths for a day or more.',
        ),
      );
      const src = el('p', 'cond-source');
      src.append(
        'Sources: ',
        sourceLink('NWS surf forecast', SOURCES.surf),
        ' · ',
        sourceLink('NOAA tides', SOURCES.tides(SIDES[s.side].tide.id)),
        ' · ',
        sourceLink('USGS rivers', SOURCES.rivers),
      );
      box.append(src);
    }
    return box;
  }

  function updatedNote() {
    if (!data?.at) return el('p', 'cond-loading', loading ? 'Loading conditions…' : 'Conditions not loaded yet.');
    const text = `Conditions from ${clockOf(data.at)}${data.stale ? " (some parts couldn't refresh)" : ''}`;
    return el('p', data.stale ? 'cond-stale' : 'cond-source', text);
  }

  function renderSide(key) {
    const s = summaries[key];
    const { level } = rateSpot({ maxSurfFt: 3 }, s);
    const body = el('div', 'sheet-body');
    body.append(el('h2', 'sheet-title', s.label));
    const head = el('div', 'badges');
    head.append(pill(level, level ? `${LEVEL_TEXT[level]} for most spots today` : 'No surf forecast'));
    body.append(head, conditionsBlock(s), updatedNote());
    const here = spots.filter((sp) => sp.side === key);
    if (here.length) {
      body.append(el('h3', 'spear-h3', 'Spots on this side'));
      const ul = el('div', 'spear-spotlist');
      for (const sp of here) {
        const r = ratingFor(sp);
        const b = el('button', 'spear-spotrow');
        b.type = 'button';
        b.append(el('span', `spear-dot spear-${r.level || 'unknown'}`), el('span', null, sp.name));
        b.addEventListener('click', () => selectSpot(sp.id, { fly: true }));
        ul.append(b);
      }
      body.append(ul);
    }
    return body;
  }

  function renderZone(z) {
    const p = z.properties;
    const body = el('div', 'sheet-body');
    body.append(el('h2', 'sheet-title', p.title));
    const head = el('div', 'badges');
    head.append(pill(p.level === 'nogo' ? 'nogo' : 'marginal', ZONE_LEVEL_TEXT[p.level]));
    body.append(head, el('p', 'spear-summary', p.summary));
    if (p.official) body.append(fact('State name', p.official));
    if (p.permitted) body.append(fact('Allowed', p.permitted));
    if (p.prohibited) body.append(fact('Not allowed', p.prohibited));
    body.append(
      el('p', 'cond-source', 'A guide only, from the state map of marine managed areas. Rules change: check with the Division of Aquatic Resources before you dive.'),
    );
    const actions = el('div', 'actions');
    const href = safeUrl(p.url);
    if (href) actions.append(linkButton('State rules', href, true));
    actions.append(linkButton('All fishing rules', SOURCES.rules, false));
    body.append(actions);
    return body;
  }

  function renderSpot(spot) {
    const s = summaries[spot.side];
    const r = ratingFor(spot);
    const body = el('div', 'sheet-body');
    body.append(el('h2', 'sheet-title', spot.name));
    const head = el('div', 'badges');
    head.append(pill(r.level, r.level ? `${LEVEL_TEXT[r.level]} today` : 'No forecast'), el('span', 'tag', s.label));
    if (!spot.verified) head.append(el('span', 'tag tag-caution', 'Not scouted yet'));
    body.append(head);
    body.append(bullets(r.reasons, 'spear-reasons') || '');

    for (const { zone: z, inside } of zonesNear(spot.lng, spot.lat)) {
      const warn = el('button', `spear-zone-warn spear-zone-${z.properties.level}`);
      warn.type = 'button';
      warn.append(
        el('strong', null, `${inside ? 'Inside' : 'Next to'}: ${z.properties.title}`),
        el('span', null, z.properties.summary),
        el('span', 'spear-zone-more', 'Tap for the state rules'),
      );
      warn.addEventListener('click', () => selectZone(z.properties.id));
      body.append(warn);
    }

    const facts = [
      fact('Entry', spot.entry),
      fact('Depth', spot.depthFt && `${spot.depthFt} ft`),
      fact('Targets', spot.targets),
      fact('Best tide', spot.bestTide),
      fact('Surf limit', `${spot.maxSurfFt ?? 3} ft${spot.maxSurfFt == null ? ' (default)' : ''}`),
      fact('Drive from home base', formatDrive(spot.driveMin)),
    ].filter(Boolean);
    const factBox = el('div', 'spear-facts');
    factBox.append(...facts);
    body.append(factBox);
    if (spot.hazards.length) {
      body.append(el('h3', 'spear-h3', 'Hazards'), bullets(spot.hazards, 'notes spear-hazards'));
    }
    if (spot.notes.length) body.append(bullets(spot.notes, 'notes'));

    body.append(el('h3', 'spear-h3', `Today on the ${s.label.toLowerCase()}`), conditionsBlock(s, { compact: true }), updatedNote());

    const actions = el('div', 'actions');
    if (APPLE) {
      actions.append(
        linkButton('Apple Maps', appleMapsUrl(spot.lat, spot.lng), true),
        linkButton('Google Maps', directionsUrl(spot.lat, spot.lng), false),
      );
    } else actions.append(linkButton('Directions', directionsUrl(spot.lat, spot.lng), true));
    actions.append(copyButton(spot));
    actions.append(
      shareButton(() => ({ title: spot.name, text: `${spot.name} (spearfishing)`, url: siteLink(`#mode=spear&spear=${encodeURIComponent(spot.id)}`) })),
    );
    const sideBtn = el('button', 'btn', `${s.label} conditions`);
    sideBtn.type = 'button';
    sideBtn.addEventListener('click', () => selectSide(spot.side));
    actions.append(sideBtn);
    for (const link of spot.links) {
      const href = safeUrl(link.url);
      if (href) actions.append(linkButton(link.label || 'Link', href, false));
    }
    body.append(actions);
    return body;
  }

  function moveTo(lng, lat, zoom) {
    const { bottom, right } = sheet.obscured();
    map.easeTo({ center: [lng, lat], zoom: zoom ?? map.getZoom(), offset: [-right / 2, -bottom / 2], duration: 600 });
  }

  function selectSpot(id, { fly = false } = {}) {
    const spot = spots.find((s) => s.id === id);
    if (!spot) return false;
    open = { kind: 'spot', id };
    sheet.openNode(`spear:${id}`, renderSpot(spot), 'Spearfishing spot');
    moveTo(spot.lng, spot.lat, fly ? Math.max(map.getZoom(), 13) : undefined);
    onSelect?.(id);
    return true;
  }
  function selectSide(key) {
    open = { kind: 'side', id: key };
    sheet.openNode(`side:${key}`, renderSide(key), `${SIDES[key].label} conditions`);
    onSelect?.(null);
  }
  function selectZone(id) {
    const z = zones.features.find((f) => f.properties.id === id);
    if (!z) return;
    open = { kind: 'zone', id };
    sheet.openNode(`zone:${id}`, renderZone(z), 'Fishing rules');
    onSelect?.(null);
  }

  // Re-draw what's showing after new conditions arrive.
  function redraw() {
    computeSummaries();
    if (ready) map.getSource(PIN_SOURCE)?.setData(spotGeoJSON());
    renderBadges();
    status.textContent = loading ? 'Updating…' : data?.at ? `Updated ${clockOf(data.at)}${data.stale ? ' (partly)' : ''}` : '';
    if (!enabled || !open || !sheet.currentId) return;
    if (open.kind === 'spot' && sheet.currentId === `spear:${open.id}`) {
      const spot = spots.find((s) => s.id === open.id);
      if (spot) sheet.openNode(sheet.currentId, renderSpot(spot), 'Spearfishing spot');
    } else if (open.kind === 'side' && sheet.currentId === `side:${open.id}`) {
      sheet.openNode(sheet.currentId, renderSide(open.id), `${SIDES[open.id].label} conditions`);
    }
  }

  async function refresh({ force = false } = {}) {
    if (loading) return loading;
    if (!force && data?.at && Date.now() - data.at < REFRESH_MS && !data.stale) return;
    loading = (async () => {
      redraw();
      try {
        data = await loadSpearConditions();
      } catch (err) {
        console.warn('Spearfishing conditions unavailable', err);
      } finally {
        loading = null;
        redraw();
      }
    })();
    return loading;
  }

  makeBadges();
  renderBadges();

  const onVisible = () => document.visibilityState === 'visible' && enabled && refresh();

  return {
    setSpots(next) {
      spots = next;
      if (ready) map.getSource(PIN_SOURCE)?.setData(spotGeoJSON());
      redraw();
    },
    async enable() {
      enabled = true;
      await addLayers();
      if (!enabled) return;
      for (const id of LAYERS) map.setLayoutProperty(id, 'visibility', 'visible');
      redraw();
      refresh();
      clearInterval(timer);
      timer = setInterval(() => refresh(), REFRESH_MS);
      document.addEventListener('visibilitychange', onVisible);
    },
    disable() {
      enabled = false;
      open = null;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
      if (ready) for (const id of LAYERS) map.getLayer(id) && map.setLayoutProperty(id, 'visibility', 'none');
    },
    selectSpot,
    toolbar,
    get enabled() {
      return enabled;
    },
  };
}
