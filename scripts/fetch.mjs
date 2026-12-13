// Fetches coffee shops from OpenStreetMap through Overpass and assigns each one to a city.
// One query for the cafés inside the bounding box, then one small per-city membership query
// ("out ids" only — the polygon math happens server-side). Chains and boba spots are dropped
// here, per data/config.json. Output: work/shops.json
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

const cfg = JSON.parse(readFileSync('data/config.json', 'utf8'));
const UA = 'boston-coffee-shops/1.0 (https://github.com/ergest/boston-coffee-shops; occasional manual refresh)';
const [south, west, north, east] = cfg.bbox;
const BBOX = `${south},${west},${north},${east}`;

// overpass-api.de bans generic user agents, so every request carries a descriptive one.
// 502s there are transient, so each endpoint gets a few tries with backoff.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function overpass(query, label) {
  const endpoints = process.env.OVERPASS ? [process.env.OVERPASS] : cfg.overpass;
  let lastError;
  for (const url of endpoints) {
    const host = new URL(url).host;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded', 'user-agent': UA },
          body: 'data=' + encodeURIComponent(query),
          signal: AbortSignal.timeout(180_000),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = JSON.parse(await res.text());
        if (json.error) throw new Error(String(json.error).slice(0, 200));
        return json.elements;
      } catch (err) {
        console.error(`fetch: ${label} attempt ${attempt} on ${new URL(url).host} failed: ${err.message}`);
        lastError = err;
        if (attempt < 3) await sleep(3000 * attempt);
      }
    }
  }
  throw new Error(`${label}: all Overpass endpoints failed (${lastError && lastError.message})`);
}

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const titleCase = (s) => String(s).toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
const CHAINS = cfg.hideChains.map(norm);
const isChain = (brand, name) => {
  const b = norm(brand), n = norm(name);
  return CHAINS.some((c) => (b && (b.includes(c) || c.includes(b))) || n.includes(c));
};

console.error('fetch: querying cafés…');
const cafes = await overpass(`[out:json][timeout:150];
(
  node["amenity"="cafe"](${BBOX});
  way["amenity"="cafe"](${BBOX});
);
out center tags;`, 'cafes');
if (!cafes.length) throw new Error('the café query returned nothing; refusing to write empty data');
console.error(`fetch: ${cafes.length} café elements`);

// Candidate cities: the configured ones plus whatever addr:city values turn up in the data
// (Boston neighborhoods fold into Boston via config). Cities in dropCities are skipped —
// their shops are excluded anyway, so their membership queries would be wasted calls.
const drop = new Set(cfg.dropCities || []);
const candSet = new Set(cfg.cities);
for (const el of cafes) {
  const ac = el.tags && el.tags['addr:city'];
  if (!ac || ac.includes('/')) continue; // some addr:city values are business names, not cities
  const c = titleCase(ac.trim());
  candSet.add(cfg.neighborhoodsToCity[c] || c);
}
const candidates = [...cfg.cities, ...[...candSet].filter((c) => !cfg.cities.includes(c))].filter((c) => !drop.has(c)).sort();

// Which cafés lie inside each city? One tiny query per city; a failure only costs that city's
// boundary match (those shops fall back to addr:city), it never fails the run.
console.error(`fetch: checking membership for ${candidates.length} cities…`);
const membership = new Map();
for (const city of candidates) {
  const name = city.replace(/["\\]/g, '\\$&');
  try {
    const els = await overpass(`[out:json][timeout:90];
area["name"="${name}"]["boundary"="administrative"]["admin_level"~"^[78]$"]->.a;
(
  node["amenity"="cafe"](area.a);
  way["amenity"="cafe"](area.a);
);
out ids;`, `city:${city}`);
    membership.set(city, new Set(els.map((e) => `${e.type}/${e.id}`)));
    console.error(`fetch:   ${city}: ${els.length} cafés`);
  } catch (err) {
    console.error(`fetch:   ${city}: failed (${err.message}); its shops will fall back to addr:city`);
  }
}

function cityOf(el, addrCity) {
  const key = `${el.type}/${el.id}`;
  for (const city of candidates) {
    const set = membership.get(city);
    if (set && set.has(key)) return city;
  }
  // No membership match: trust addr:city, folding Boston neighborhoods into Boston.
  if (addrCity) {
    const c = titleCase(addrCity.trim());
    return cfg.neighborhoodsToCity[c] || c;
  }
  return 'Other';
}

const shops = [];
const byKey = new Map();
for (const el of cafes) {
  const t = el.tags || {};
  if (!t.name) continue;
  if (Object.keys(t).some((k) => /^(disused|abandoned|was):/.test(k))) continue;
  const cuisines = (t.cuisine || '').split(';').map((c) => c.trim());
  if (cuisines.some((c) => cfg.excludeCuisines.includes(c))) continue;
  if (isChain(t.brand, t.name)) continue;
  const lat = el.lat ?? (el.center && el.center.lat);
  const lon = el.lon ?? (el.center && el.center.lon);
  if (lat == null || lon == null) continue;
  const address = [t['addr:housenumber'], t['addr:street']].filter(Boolean).join(' ');
  const city = cityOf(el, t['addr:city']);
  if (drop.has(city)) continue; // dropped city (config dropCities), incl. unassigned "Other"
  const idKey = address ? `${norm(t.name)}|${norm(address)}` : `${norm(t.name)}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
  const shop = {
    id: createHash('sha1').update(idKey).digest('hex').slice(0, 10),
    name: String(t.name).trim(),
    city,
    lat: +lat.toFixed(6),
    lon: +lon.toFixed(6),
    address,
    postcode: t['addr:postcode'] || '',
    website: t.website || t['contact:website'] || '',
    phone: t.phone || t['contact:phone'] || '',
    hours: t.opening_hours || '',
    cuisine: t.cuisine || '',
    wifi: /^(wlan|yes)$/i.test(t.internet_access || ''),
    outdoor: !!t.outdoor_seating && t.outdoor_seating !== 'no',
    takeaway: !!t.takeaway && t.takeaway !== 'no',
    wheelchair: !!t.wheelchair && t.wheelchair !== 'no',
    osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`,
  };
  // The same café can appear as both a node and its building way: keep the richer record.
  const key = `${norm(t.name)}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
  const prev = byKey.get(key);
  const filled = (s) => Object.values(s).filter((v) => v !== '' && v !== false).length;
  if (!prev || filled(shop) > filled(prev)) byKey.set(key, shop);
}
const list = [...byKey.values()].sort((a, b) => a.name.localeCompare(b.name) || a.city.localeCompare(b.city));

const perCity = {};
for (const s of list) perCity[s.city] = (perCity[s.city] || 0) + 1;
console.error('fetch: ' + list.length + ' shops — ' + Object.entries(perCity).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', '));

mkdirSync('work', { recursive: true });
writeFileSync('work/shops.json', JSON.stringify({ generatedAt: new Date().toISOString(), bbox: cfg.bbox, count: list.length, shops: list }, null, 1) + '\n');
console.error('fetch: wrote work/shops.json');
