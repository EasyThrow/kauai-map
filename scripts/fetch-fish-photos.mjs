// Find a free-licence photo for each fish in src/spear/fish.js and save its address,
// author and license to src/spear/fish-photos.json.
//
//   npm run fetch-fish-photos           (only fish without a photo yet)
//   npm run fetch-fish-photos -- --all  (look up every fish again)
//
// Uses the species' Wikipedia article image, then checks on Wikimedia Commons that it is
// CC BY, CC BY-SA, CC0 or public domain. If the article has none, the first suitable
// Commons file named after the species is used. Anything else is skipped (the card then shows
// no photo, and its "Photos" link still works).
import { writeFileSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FISH } from '../src/spear/fish.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const HEADERS = { 'User-Agent': 'trip-map-fish-guide/1.0 (personal, non-commercial)' };
const OK_LICENSE = /^(CC BY(-SA)? [\d.]+|CC0|Public domain|PD)/i;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function json(url) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(url, { headers: HEADERS });
    if (res.status === 429) {
      await sleep(3000 * (i + 1));
      continue;
    }
    if (!res.ok) return null;
    return res.json();
  }
  return null;
}

const strip = (html) =>
  String(html || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/\s+/g, ' ')
    .trim();

async function articleImageFile(title) {
  const q = new URL('https://en.wikipedia.org/w/api.php');
  q.search = new URLSearchParams({ action: 'query', titles: title, prop: 'pageimages', piprop: 'name', redirects: '1', format: 'json' });
  const j = await json(q);
  const page = Object.values(j?.query?.pages || {})[0];
  return page?.pageimage || null;
}

async function commonsInfo(file) {
  const q = new URL('https://commons.wikimedia.org/w/api.php');
  q.search = new URLSearchParams({
    action: 'query',
    titles: `File:${file}`,
    prop: 'imageinfo',
    iiprop: 'url|extmetadata',
    iiurlwidth: '640',
    format: 'json',
  });
  const j = await json(q);
  const page = Object.values(j?.query?.pages || {})[0];
  const info = page?.imageinfo?.[0];
  if (!info) return null; // not on Commons (e.g. a fair-use file on Wikipedia)
  const m = info.extmetadata || {};
  const license = strip(m.LicenseShortName?.value);
  if (!OK_LICENSE.test(license)) return { skipped: license || 'unknown license' };
  return {
    url: info.thumburl || info.url,
    page: info.descriptionurl,
    credit: strip(m.Artist?.value) || 'Wikimedia Commons',
    license,
  };
}

async function commonsSearch(name) {
  const q = new URL('https://commons.wikimedia.org/w/api.php');
  q.search = new URLSearchParams({ action: 'query', list: 'search', srsearch: `intitle:"${name}" filetype:bitmap`, srnamespace: '6', srlimit: '6', format: 'json' });
  const j = await json(q);
  return (j?.query?.search || []).map((r) => r.title.replace(/^File:/, ''));
}

const OUT = resolve(root, 'src/spear/fish-photos.json');
const all = process.argv.includes('--all');
const out = !all && existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')) : {};
for (const f of FISH) {
  if (out[f.id]) continue;
  const file = await articleImageFile(f.scientific);
  let info = file ? await commonsInfo(file) : null;
  if (!info?.url) {
    for (const name of await commonsSearch(f.scientific)) {
      const found = await commonsInfo(name);
      if (found?.url) {
        info = found;
        break;
      }
      await sleep(300);
    }
  }
  if (info?.url) {
    out[f.id] = info;
    console.log(`ok    ${f.id.padEnd(22)} ${info.license} · ${info.credit.slice(0, 40)}`);
  } else console.log(`none  ${f.id.padEnd(22)} ${info?.skipped || (file ? 'not on Commons' : 'no article image')}`);
  await sleep(300);
}
for (const id of Object.keys(out)) if (!FISH.some((f) => f.id === id)) delete out[id];
writeFileSync(OUT, JSON.stringify(out, null, 1) + '\n');
console.log(`Saved ${Object.keys(out).length} of ${FISH.length} photos -> src/spear/fish-photos.json`);
