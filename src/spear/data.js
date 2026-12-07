// Spearfishing spots from the Sheet's "Spearfishing" tab. One row per spot.
// Columns: id, name, side, lat, lng, entry, depth_ft, targets, best_tide, max_surf_ft,
//          drive_min, hazards, notes, links, verified
import { splitCoordPair, slugify } from '../data.js';
import { SIDES } from './conditions.js';

const list = (value, sep) =>
  String(value || '')
    .split(sep)
    .map((s) => s.trim())
    .filter(Boolean);
const num = (v) => {
  const s = String(v ?? '').trim();
  const n = Number(s);
  return s === '' || Number.isNaN(n) ? null : n;
};

// Returns { spots, warnings } (warnings name the Sheet row).
export function parseSpear(rows) {
  const spots = [];
  const warnings = [];
  const seen = new Set();
  for (const raw of rows) {
    const r = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k.trim().toLowerCase(), String(v ?? '').trim()]));
    if (!r.name && !r.lat) continue;
    const pair = splitCoordPair(r.lat || '');
    const lat = num(pair ? pair.lat : r.lat);
    const lng = num(pair ? pair.lng : r.lng);
    const id = r.id || slugify(r.name || '');
    const side = (r.side || '').toLowerCase();
    const warn = (msg) => warnings.push({ row: raw.__row, label: `Spearfishing: ${r.name || id || 'row'}`, msg });
    if (!r.name) { warn('missing name'); continue; }
    if (lat == null || lng == null) { warn('missing coordinates'); continue; }
    if (!SIDES[side]) { warn(`side must be north, east, south or west (got "${r.side}")`); continue; }
    if (seen.has(id)) { warn(`duplicate id "${id}"`); continue; }
    seen.add(id);
    spots.push({
      id,
      name: r.name,
      side,
      lat,
      lng,
      entry: r.entry,
      depthFt: r.depth_ft,
      targets: r.targets,
      bestTide: r.best_tide,
      maxSurfFt: num(r.max_surf_ft),
      driveMin: num(r.drive_min),
      hazards: list(r.hazards, '//'),
      notes: list(r.notes, '//'),
      links: list(r.links, ';;')
        .map((p) => {
          const i = p.indexOf('|');
          return i < 0 ? null : { label: p.slice(0, i).trim(), url: p.slice(i + 1).trim() };
        })
        .filter(Boolean),
      verified: (r.verified || '').toUpperCase() === 'Y',
    });
  }
  return { spots, warnings };
}
