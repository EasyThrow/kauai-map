// "Add spot" in spearfishing mode: pick a point, then copy a ready-made row for the
// Sheet's Spearfishing tab (paste it into column A of an empty row). Nothing is sent
// anywhere; the Sheet stays the only place spots are added.
import { createPointPicker, el, zoomHint } from '../ui/suggest.js';
import { copyText } from '../share.js';
import { SIDES } from './conditions.js';
import { zonesNear } from './mode.js';

// Same order as the Spearfishing tab's header row.
export const SPEAR_COLUMNS = [
  'id', 'name', 'side', 'lat', 'lng', 'entry', 'depth_ft', 'targets', 'best_tide',
  'max_surf_ft', 'drive_min', 'hazards', 'notes', 'links', 'verified',
];

// Rough middle of Kauai. The side is a guess from the compass direction to the point.
const CENTER = { lat: 22.06, lng: -159.53 };
export function guessSide({ lat, lng }) {
  const dy = lat - CENTER.lat;
  const dx = (lng - CENTER.lng) * Math.cos((CENTER.lat * Math.PI) / 180);
  const deg = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
  let best = null;
  let bestD = Infinity;
  for (const [key, s] of Object.entries(SIDES)) {
    const d = Math.abs(((deg - s.facing + 540) % 360) - 180);
    if (d < bestD) (best = key), (bestD = d);
  }
  return best;
}

// Tabs or line breaks inside a cell would split it when pasted.
const cell = (v) => String(v ?? '').replace(/[\t\r\n]+/g, ' ').trim();

export function spearRow({ name, side, lat, lng }) {
  const values = { name, side, lat: lat.toFixed(5), lng: lng.toFixed(5), verified: 'N' };
  return SPEAR_COLUMNS.map((c) => cell(values[c])).join('\t');
}

export function createAddSpot(map, { enabled, onStart, mount }) {
  return createPointPicker(map, {
    label: 'Add spot',
    bannerText: 'Tap the map where the spot is',
    className: 'suggest-spear',
    enabled,
    onStart,
    mount,
    render(lngLat, close) {
      const side = guessSide(lngLat);
      const box = el('div', 'suggest-box addspot');
      box.append(el('strong', null, 'New spearfishing spot'));
      box.append(el('div', 'suggest-coords', `${lngLat.lat.toFixed(5)}, ${lngLat.lng.toFixed(5)} · ${SIDES[side].label}`));

      const near = zonesNear(lngLat.lng, lngLat.lat);
      const nogo = near.find((n) => n.zone.properties.level === 'nogo');
      const rules = near.find((n) => n.zone.properties.level === 'restricted');
      if (nogo) box.append(el('div', 'addspot-zone addspot-nogo', `${nogo.inside ? 'Inside' : 'Next to'} a no-spearing zone: ${nogo.zone.properties.title}`));
      else if (rules) box.append(el('div', 'addspot-zone addspot-rules', `Rules apply here: ${rules.zone.properties.title}`));
      zoomHint(map, box);

      const label = el('label', 'addspot-label', 'Name');
      const input = el('input', 'addspot-name');
      input.type = 'text';
      input.placeholder = 'e.g. Reef past the point';
      input.autocomplete = 'off';
      label.append(input);
      box.append(label);

      const copy = el('button', 'btn btn-primary', 'Copy row for Sheet');
      copy.type = 'button';
      const no = el('button', 'btn', 'Cancel');
      no.type = 'button';
      no.addEventListener('click', close);
      const done = el('div', 'addspot-done');
      copy.addEventListener('click', async () => {
        const row = spearRow({ name: input.value, side, lat: lngLat.lat, lng: lngLat.lng });
        const ok = await copyText(row);
        done.replaceChildren();
        if (ok) {
          copy.textContent = 'Copied';
          copy.classList.add('btn-done');
          done.append(
            document.createTextNode('In the Spearfishing tab, click column A of an empty row and paste.'),
            ...(input.value.trim() ? [] : [el('div', null, 'Type a name in the Sheet: rows without one stay hidden.')]),
          );
        } else {
          // Copying blocked: show the row so it can be selected by hand.
          const ta = el('textarea', 'addspot-row');
          ta.readOnly = true;
          ta.value = row;
          done.append(document.createTextNode('Copy this and paste it into column A:'), ta);
          ta.select();
        }
      });
      input.addEventListener('keydown', (e) => e.key === 'Enter' && copy.click());

      const actions = el('div', 'actions');
      actions.append(copy, no);
      box.append(actions, done);
      return box;
    },
  });
}
