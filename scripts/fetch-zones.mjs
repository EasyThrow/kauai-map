// Build src/spear/zones.json: fishing rule zones shown in Spearfishing mode.
//
//   npm run fetch-zones     (re-run if the state updates its rules or boundaries)
//
// Boundaries and rule text come from the State of Hawaii's "Marine Managed Areas (DAR)"
// map layer (Statewide GIS Program). The state's Waimea polygon is the 50-yard area
// around the pier itself, so it is shown as a no-spearing zone.
//
// This is a guide, not the law. The app links every zone to the state's own page.
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LAYER = 'https://geodata.hawaii.gov/arcgis/rest/services/CoastalMarine/MapServer/39';

// Which state zones to show, and how. Matched by name so a re-numbered layer still works.
const ZONES = [
  {
    match: /^Haena CBSFA$/,
    id: 'haena',
    level: 'restricted',
    title: 'Hāʻena fishing area: pole spear only, daytime',
    summary:
      'Pole spears 8 ft or shorter, 6 AM to 6 PM only. No spear guns, no night spearing, no fish feeding. Lobster: 2 per day by hand only. Heʻe (octopus): 2 per day. Selling the catch is not allowed.',
  },
  {
    match: /^Haena CBSFA: Makua Puuhonua$/,
    id: 'makua',
    level: 'nogo',
    title: 'Makua Puʻuhonua: no entry',
    summary: 'No entry at all, for swimmers or boats, without a state permit. This is a rest area for the reef.',
  },
  {
    match: /^Hanamaulu Bay & Ahukini Recreational Pier FMA: Zone [12]$/,
    id: 'hanamaulu',
    level: 'nogo',
    title: 'Hanamāʻulu Bay: no swimming',
    summary:
      'State rules for this zone prohibit swimming, and spearing within 50 yards of Ahukini pier. Treat the whole bay as off-limits for diving.',
  },
  {
    match: /^Waimea Bay & Waimea Recreational Pier FMA$/,
    id: 'waimea-pier',
    level: 'nogo',
    title: 'Waimea pier: no spearing within 50 yards',
    summary: 'No spears, traps or nets (except crab nets) within 50 yards of Waimea pier. The rest of Waimea Bay follows the normal statewide rules.',
  },
];

const round = (geom) => JSON.parse(JSON.stringify(geom, (k, v) => (typeof v === 'number' ? +v.toFixed(6) : v)));
const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

const q = new URL(`${LAYER}/query`);
q.search = new URLSearchParams({
  where: "major_class IN ('CBSFA','FMA')",
  geometry: '-159.85,21.8,-159.25,22.3',
  geometryType: 'esriGeometryEnvelope',
  inSR: '4326',
  spatialRel: 'esriSpatialRelIntersects',
  outFields: 'site_name,site_label,url,permitted,prohibited',
  returnGeometry: 'true',
  outSR: '4326',
  f: 'geojson',
}).toString();
const res = await fetch(q);
if (!res.ok) throw new Error(`State layer request failed: HTTP ${res.status}`);
const data = await res.json();

const features = [];
for (const z of ZONES) {
  const found = data.features.filter((f) => z.match.test(f.properties.site_name));
  if (!found.length) throw new Error(`Zone not found in the state layer: ${z.match}`);
  found.forEach((f, i) =>
    features.push({
      type: 'Feature',
      id: features.length,
      geometry: round(f.geometry),
      properties: {
        id: found.length > 1 ? `${z.id}-${i + 1}` : z.id,
        level: z.level,
        title: z.title,
        summary: z.summary,
        official: f.properties.site_label,
        permitted: clean(f.properties.permitted) === 'N/A' ? '' : clean(f.properties.permitted),
        prohibited: clean(f.properties.prohibited),
        url: String(f.properties.url || '').replace(/^http:/, 'https:'),
      },
    }),
  );
}
const out = resolve(root, 'src/spear/zones.json');
mkdirSync(dirname(out), { recursive: true });
writeFileSync(
  out,
  JSON.stringify({
    source: 'State of Hawaii DAR Marine Managed Areas layer (geodata.hawaii.gov)',
    fetched: new Date().toISOString().slice(0, 10),
    type: 'FeatureCollection',
    features,
  }),
);
console.log(`Wrote src/spear/zones.json: ${features.length} zones`);
for (const f of features) console.log(`  ${f.properties.level.padEnd(10)} ${f.properties.id}`);
