// Merges work/shops.json with data/curated.json and publishes app/data/shops.{json,js}.
// The gate refuses to publish if the shop count fell by more than half since the last good
// export (a broken endpoint or query change), so app/data keeps the last good data.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const args = process.argv.slice(2);
const force = args.includes('--force');

const cfg = JSON.parse(readFileSync('data/config.json', 'utf8'));
const curated = JSON.parse(readFileSync('data/curated.json', 'utf8'));
const data = JSON.parse(readFileSync('work/shops.json', 'utf8'));

const countBy = (shops) => Object.fromEntries(shops.map((s) => [s.city, 0]).map(([c]) => [c, shops.filter((s) => s.city === c).length]));

const prevPath = 'app/data/shops.json';
if (existsSync(prevPath)) {
  let prev = null;
  try { prev = JSON.parse(readFileSync(prevPath, 'utf8')); } catch {}
  if (prev && prev.shops && prev.shops.length) {
    const drop = 1 - data.shops.length / prev.shops.length;
    if (drop > 0.5 && !force) {
      console.error(`gate: shop count fell ${Math.round(drop * 100)}% (${prev.shops.length} -> ${data.shops.length}); refusing to publish. Re-run with --force if this is real.`);
      process.exit(1);
    }
    const before = countBy(prev.shops);
    for (const city of cfg.cities) {
      const now = data.shops.filter((s) => s.city === city).length;
      if (before[city] > 0 && now === 0) console.error(`gate: warning: no shops left in ${city} (was ${before[city]})`);
    }
  }
}

const shops = [];
const drop = new Set(cfg.dropCities || []);
for (const s of data.shops) {
  if (drop.has(s.city)) continue; // config dropCities applies on export too, without a re-fetch
  const c = curated[s.id];
  if (c && c.hide) continue;
  // Curated overrides win over the fetched values; evidence for fills lives in
  // curated.json itself (see check.mjs), not in the published data.
  if (c && c.name) s.name = c.name;
  if (c && c.note) s.note = c.note;
  if (c && c.hours) s.hours = c.hours;
  if (c && typeof c.wifi === 'boolean') s.wifi = c.wifi;
  if (c && typeof c.outdoor === 'boolean') s.outdoor = c.outdoor;
  // An empty-string website in curated.json clears a dead or social-media link.
  if ('website' in c) s.website = c.website || '';
  s.mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(s.address ? `${s.name}, ${s.address}, ${s.city}, MA` : `${s.lat},${s.lon}`)}`;
  shops.push(s);
}

const cities = [...new Set(shops.map((s) => s.city))].sort((a, b) => (a === 'Other') - (b === 'Other') || a.localeCompare(b));
const payload = { generatedAt: new Date().toISOString(), window: { bbox: cfg.bbox, cities }, shops };

mkdirSync('app/data', { recursive: true });
writeFileSync('app/data/shops.json', JSON.stringify(payload, null, 1) + '\n');
// shops.js is what the app loads, so it works from file:// without a server.
writeFileSync('app/data/shops.js', `window.SHOPS_DATA = ${JSON.stringify(payload)};\n`);

const perCity = {};
for (const s of shops) perCity[s.city] = (perCity[s.city] || 0) + 1;
console.error(`export: wrote app/data/shops.js — ${shops.length} shops — ` + Object.entries(perCity).sort((a, b) => b[1] - a[1]).map(([c, n]) => `${c} ${n}`).join(', '));
