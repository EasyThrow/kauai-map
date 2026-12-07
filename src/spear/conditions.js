// Spearfishing conditions for the four sides of the island, from free public sources:
// - Surf: National Weather Service Hawaii Surf Zone Forecast (Kauai table, by shore)
// - Tides: NOAA predictions from the station nearest each side
// - Wind: National Weather Service forecast for a point on each side
// - Water clarity clue: live USGS river flow against its normal (last 30 days' median).
//   Brown runoff after rain is the main thing that ruins visibility near shore.
// The last good copy is kept on this device for offline use.
import { getJson, forecastFor, surf, tides } from '../conditions.js';

const CACHE_KEY = 'kauai-map:spear-conditions';
const USGS = 'https://waterservices.usgs.gov/nwis';

// facing: compass bearing the shore looks out to (wind from within ±67.5° is onshore).
export const SIDES = {
  north: {
    label: 'North shore',
    short: 'N',
    facing: 0,
    surfShore: 'North',
    tide: { id: '1611683', name: 'Hanalei' },
    weather: { lat: 22.2, lng: -159.48 },
    rivers: [
      { id: '16103000', name: 'Hanalei River' },
      { id: '16108000', name: 'Wainiha River' },
    ],
  },
  east: {
    label: 'East side',
    short: 'E',
    facing: 90,
    surfShore: 'East',
    tide: { id: '1611400', name: 'Nawiliwili' },
    weather: { lat: 22.07, lng: -159.33 },
    rivers: [
      { id: '16068000', name: 'Wailua River (north fork)' },
      { id: '16071500', name: 'Opaekaa Stream' },
    ],
  },
  south: {
    label: 'South shore',
    short: 'S',
    facing: 180,
    surfShore: 'South',
    tide: { id: '1611347', name: 'Port Allen' },
    weather: { lat: 21.89, lng: -159.5 },
    rivers: [{ id: '16052350', name: 'Lawai Stream' }],
  },
  west: {
    label: 'West side',
    short: 'W',
    facing: 270,
    surfShore: 'West',
    tide: { id: '1611347', name: 'Port Allen' },
    weather: { lat: 21.98, lng: -159.74 },
    rivers: [{ id: '16031000', name: 'Waimea River' }],
  },
};
export const SIDE_KEYS = Object.keys(SIDES);

const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const bearing = (dir) => {
  const i = COMPASS.indexOf(String(dir || '').trim().toUpperCase());
  return i < 0 ? null : i * 22.5;
};
const angleBetween = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

// "10 to 15 mph" -> 15
const topSpeed = (text) => {
  const nums = String(text || '').match(/\d+/g);
  return nums ? Math.max(...nums.map(Number)) : null;
};

// Wind for a side: onshore / offshore / cross-shore.
export function windFor(side, dirText, speedText) {
  const from = bearing(dirText);
  const mph = topSpeed(speedText);
  if (from == null) return { dir: dirText || '', mph, relation: null };
  const d = angleBetween(from, SIDES[side].facing);
  const relation = d <= 67.5 ? 'onshore' : d >= 112.5 ? 'offshore' : 'cross-shore';
  return { dir: dirText, mph, relation };
}

// "2–4" -> 4
export const topOfRange = (range) => {
  const nums = String(range || '').match(/\d+(\.\d+)?/g);
  return nums ? Math.max(...nums.map(Number)) : null;
};

const median = (xs) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// Rivers: { id -> { now, normal, ratio, at } }
async function riverFlows(ids) {
  const list = ids.join(',');
  const [iv, dv] = await Promise.all([
    // USGS often takes 5+ seconds.
    getJson(`${USGS}/iv/?format=json&sites=${list}&parameterCd=00060&siteStatus=active`, { timeoutMs: 25000 }),
    getJson(`${USGS}/dv/?format=json&sites=${list}&parameterCd=00060&period=P30D`, { timeoutMs: 25000 }),
  ]);
  const series = (j) =>
    Object.fromEntries(
      (j.value?.timeSeries || []).map((t) => [t.sourceInfo.siteCode[0].value, t.values[0]?.value || []]),
    );
  const now = series(iv);
  const daily = series(dv);
  const out = {};
  for (const id of ids) {
    const last = (now[id] || []).filter((v) => Number(v.value) >= 0).at(-1);
    const normal = median((daily[id] || []).map((v) => Number(v.value)).filter((v) => v >= 0));
    if (!last || !normal) continue;
    const value = Number(last.value);
    out[id] = { now: value, normal, ratio: value / normal, at: last.dateTime };
  }
  return out;
}

// Clarity clue from the side's rivers: the highest ratio counts.
export function clarityFor(side, rivers) {
  const readings = SIDES[side].rivers.map((r) => ({ ...r, ...(rivers?.[r.id] || {}) })).filter((r) => r.ratio != null);
  if (!readings.length) return { level: null, readings };
  const worst = Math.max(...readings.map((r) => r.ratio));
  const level = worst >= 3 ? 'murky' : worst >= 1.5 ? 'some' : 'normal';
  return { level, readings };
}

export const CLARITY_TEXT = {
  murky: 'Rivers running high: expect brown water near river mouths',
  some: 'Some runoff: water may be cloudy near river mouths',
  normal: 'Rivers at normal levels',
};

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
  } catch {
    return null;
  }
}
function writeCache(v) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(v));
  } catch {
    /* fine */
  }
}
export const savedSpearConditions = readCache;

// Everything for the four sides. Each part fails on its own and falls back to the saved copy.
export async function loadSpearConditions() {
  const saved = readCache() || {};
  const settle = (p) => p.then((value) => ({ value }), (error) => ({ error }));
  const stations = [...new Set(SIDE_KEYS.map((k) => SIDES[k].tide.id))];
  const riverIds = SIDE_KEYS.flatMap((k) => SIDES[k].rivers.map((r) => r.id));
  const [surfR, tideRs, weatherRs, riversR] = await Promise.all([
    settle(surf()),
    Promise.all(stations.map((id) => settle(tides(id)))),
    Promise.all(SIDE_KEYS.map((k) => settle(forecastFor(SIDES[k].weather.lat, SIDES[k].weather.lng)))),
    settle(riverFlows(riverIds)),
  ]);
  const now = Date.now();
  const out = {
    at: now,
    surf: surfR.value ?? saved.surf ?? null,
    tides: Object.fromEntries(stations.map((id, i) => [id, tideRs[i].value ?? saved.tides?.[id] ?? null])),
    weather: Object.fromEntries(SIDE_KEYS.map((k, i) => [k, weatherRs[i].value ?? saved.weather?.[k] ?? null])),
    rivers: riversR.value ?? saved.rivers ?? null,
    stale: [surfR, ...tideRs, ...weatherRs, riversR].some((r) => r.error),
  };
  writeCache(out);
  return out;
}

// --- Per side and per spot ------------------------------------------------------------

const HST_MS = -10 * 3600000;
// NOAA times are local "YYYY-MM-DD HH:MM" -> epoch ms
const tideEpoch = (t) => {
  const [d, hm] = t.split(' ');
  const [y, m, day] = d.split('-').map(Number);
  const [h, min] = hm.split(':').map(Number);
  return Date.UTC(y, m - 1, day, h, min) - HST_MS;
};

export function sideSummary(side, data, now = Date.now()) {
  const def = SIDES[side];
  const surfRow = data?.surf?.shores?.find((s) => s.shore === def.surfShore);
  const surfDays = (data?.surf?.days || []).map((day, i) => ({ day, range: surfRow?.ranges?.[i] ?? null }));
  const today = surfRow?.ranges?.[0] ?? null;

  const events = (data?.tides?.[def.tide.id] || []).map((t) => ({ ...t, at: tideEpoch(t.t) }));
  const next = events.filter((e) => e.at > now).slice(0, 4);
  // Rising if the next turn is a high tide.
  const trend = next[0] ? (next[0].high ? 'rising' : 'falling') : null;

  const period = data?.weather?.[side]?.days?.[0];
  const half = period?.day || period?.night;
  const wind = half ? windFor(side, ...splitWind(half.wind)) : null;

  return {
    side,
    ...def,
    surfToday: today,
    surfTop: topOfRange(today),
    surfDays,
    surfIssued: data?.surf?.issued || '',
    tide: { station: def.tide.name, trend, next },
    wind,
    weatherShort: half?.short || '',
    rain: half?.rain ?? null,
    clarity: clarityFor(side, data?.rivers),
  };
}

// "ENE 16 mph" -> ["ENE", "16 mph"]
function splitWind(text) {
  const m = String(text || '').match(/^([NSEW]{1,3})\s+(.*)$/i);
  return m ? [m[1], m[2]] : ['', text];
}

// Today's call for a spot: good / marginal / nogo, or null when there's no surf data.
// Surf over the spot's limit decides most of it; strong onshore wind or murky water
// knock a "good" day down to "marginal".
export function rateSpot(spot, summary) {
  if (!summary || summary.surfTop == null) return { level: null, reasons: ['No surf forecast right now'] };
  const limit = spot.maxSurfFt ?? 3;
  const reasons = [];
  let level;
  if (summary.surfTop <= limit) level = 'good';
  else if (summary.surfTop <= limit + 2) level = 'marginal';
  else level = 'nogo';
  reasons.push(`Surf ${summary.surfToday} ft on the ${summary.label.toLowerCase()} (this spot's limit: ${limit} ft)`);
  if (summary.wind?.relation === 'onshore' && summary.wind.mph >= 15) {
    reasons.push(`Onshore wind ${summary.wind.dir} ${summary.wind.mph} mph: choppy`);
    if (level === 'good') level = 'marginal';
  }
  if (summary.clarity.level === 'murky') {
    reasons.push('Rivers running high: likely poor visibility near river mouths');
    if (level === 'good') level = 'marginal';
  }
  return { level, reasons };
}

export const LEVEL_TEXT = { good: 'Good', marginal: 'Marginal', nogo: 'No-go', null: 'Unknown' };
export const LEVEL_COLOR = { good: '#1a8f55', marginal: '#c98a0b', nogo: '#c8382c', unknown: '#6b7a72' };
