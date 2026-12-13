// Discovers websites for shops that are missing one, then records each found site in
// work/websites.json — never in curated.json directly (that stays hand-curated).
//
// The boston-events invariant applies: a website is only recorded when the fetched page
// proves it is the shop's own site. A candidate passes when:
//   - its domain is not a known aggregator/social/delivery/news site,
//   - the page text contains the shop's name (or all its significant words),
//   - the page also mentions the city, street or postcode,
//   - the page <title> or the domain carries a name token (blocks listicles that merely
//     mention the shop).
// Every recorded site keeps an evidence quote from the fetched text for check.mjs.
//
//   node scripts/discover-websites.mjs            all shops missing a website
//   node scripts/discover-websites.mjs --limit 15 first 15 only (trial)
// Costs 2 Firecrawl credits per search; verification fetches are free.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fetchPage, sleep } from './lib/text.mjs';

const args = process.argv.slice(2);
const limit = args.includes('--limit') ? +args[args.indexOf('--limit') + 1] : Infinity;

const published = JSON.parse(readFileSync('app/data/shops.json', 'utf8'));
const gaps = JSON.parse(readFileSync('work/gaps.json', 'utf8'));
const byId = Object.fromEntries(published.shops.map((s) => [s.id, s]));
const targets = gaps.noWebsite.map((id) => byId[id]).filter(Boolean).slice(0, limit);
// Resumable: shops already in work/websites.json are skipped, and a search that already
// ran (its .firecrawl/discover-<id>.json exists) is reused instead of paying for it again.
const prior = existsSync('work/websites.json') ? JSON.parse(readFileSync('work/websites.json', 'utf8')).results : [];
const done = new Map(prior.map((r) => [r.id, r]));
console.error(`discover: ${targets.length} shops in scope, ${done.size} already done`);

const SKIP = /(^|\.)(yelp|google|facebook|instagram|twitter|tiktok|youtube|linkedin|pinterest|tripadvisor|yellowpages|superpages|mapquest|foursquare|opentable|resy|toasttab|doordash|postmates|grubhub|ubereats|seamless|birdeye|citysearch|whitepages|bnb|eventbrite|boston\.com|bostonglobe|timeboston|wbur|evhit|bostonmagazine|thebulle|timeout|thrillist|businessinsider|mapables|hubspot|linktr|beacons|campsite|sitecore|godaddy|domains|washingtonpost|nytimes|cnn|bbc|reddit|quora|medium|substack|glassdoor|indeed|ziprecruiter|angili|angi|houzz|thumbtack|bbb|com|baristafy|coffeerite|coffeezine|menupix|menuplace|joe|coffeeshopnearme)($|\.)/i;
// Directory-style paths (locations/view.php?id=, /place/…, /listing/…): a listing about the
// shop is not the shop's own website.
const SKIP_PATH = /\/(locations?\/view|place\/|business\/|listing\/|directory\/|store\/view|venue\/)/i;

const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const tokens = (s) => norm(s).split(' ').filter((w) => w.length >= 3 && !['the', 'and', 'cafe', 'coffee', 'bar', 'shop', 'store', 'inc', 'llc', 'co'].includes(w));

function titleOf(html) {
  const m = String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return m ? m[1] : '';
}

// fetchPage strips the title, so re-fetch the raw HTML for the title check when needed.
async function rawHtml(url) {
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': 'boston-coffee-shops/1.0 (website discovery; occasional manual run)' } });
    return res.ok ? await res.text() : '';
  } catch { return ''; }
}

function verify(shop, url, page) {
  let host, path;
  try { ({ hostname: host, pathname: path } = new URL(url)); } catch { return null; }
  if (SKIP.test(host) || SKIP_PATH.test(path)) return null;
  const text = norm(page.text);
  const name = norm(shop.name);
  const toks = tokens(shop.name);
  const nameOk = text.includes(name) || (toks.length && toks.every((t) => text.includes(t)));
  if (!nameOk) return null;
  const street = norm(shop.address).match(/\d+[\w\s.-]*?(?:st|street|ave|avenue|rd|road|blvd|boulevard|dr|drive|ln|lane|way|pkwy|parkway|ct|court|sq|square|ter|terrace|pl|place|cir|circle)?/i)?.[0]?.trim();
  const placeOk = (shop.city && text.includes(norm(shop.city)))
    || (street && street.length > 3 && text.includes(street))
    || (shop.postcode && page.text.includes(shop.postcode));
  if (!placeOk) return null;
  return { host, street };
}

const results = [];
for (const shop of targets) {
  if (done.has(shop.id)) { results.push(done.get(shop.id)); continue; }
  const query = `"${shop.name}" ${shop.city}${shop.address ? ` ${shop.address}` : ''} MA`;
  const outFile = `.firecrawl/discover-${shop.id}.json`;
  let urls = [];
  if (existsSync(outFile)) {
    try { urls = (JSON.parse(readFileSync(outFile, 'utf8')).data?.web || []).map((w) => w.url).filter(Boolean); } catch {}
  } else {
    const r = spawnSync('firecrawl', ['search', query, '--limit', '5', '-o', outFile, '--json'], { encoding: 'utf8', timeout: 90_000 });
    try {
      const j = JSON.parse(readFileSync(outFile, 'utf8'));
      urls = (j.data?.web || []).map((w) => w.url).filter(Boolean);
    } catch { /* search failed or wrote nothing */ }
  }
  const entry = { id: shop.id, name: shop.name, city: shop.city, query, status: 'notfound', candidates: urls.length };
  for (const url of urls.slice(0, 6)) {
    let host;
    try { host = new URL(url).hostname; } catch { continue; }
    if (SKIP.test(host) || SKIP_PATH.test(new URL(url).pathname)) continue;
    const page = await fetchPage(url);
    if (!page.ok) continue;
    const v = verify(shop, url, page);
    if (!v) continue;
    // The title (or domain) must carry a name token: blocks listicles that merely mention the shop.
    const title = norm(titleOf(await rawHtml(url)));
    const dom = norm(v.host.replace(/\./g, ' '));
    const nameTok = tokens(shop.name)[0] || norm(shop.name).split(' ')[0];
    if (!(title.includes(nameTok) || dom.includes(nameTok) || norm(shop.name).split(' ').every((w) => dom.includes(w)))) {
      entry.rejectedListicle = (entry.rejectedListicle || []).concat(url);
      continue;
    }
    // Evidence: a line of the page text that carries the name (and place when possible).
    const line = page.text.split('\n').find((l) => norm(l).includes(norm(shop.name))) || page.text.split('\n').find((l) => tokens(shop.name).every((t) => norm(l).includes(t))) || '';
    entry.status = 'found';
    entry.url = url;
    entry.evidence = { url, quotes: line.trim().slice(0, 160) ? [line.trim().slice(0, 160)] : [] };
    break;
  }
  results.push(entry);
  console.error(`discover: ${entry.status === 'found' ? 'FOUND' : '  —  '} ${shop.name} (${shop.city})${entry.status === 'found' ? ' → ' + entry.url : ''}`);
  await sleep(700);
}

mkdirSync('work', { recursive: true });
writeFileSync('work/websites.json', JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 1) + '\n');
const found = results.filter((r) => r.status === 'found').length;
console.error(`discover: ${found}/${results.length} websites found; wrote work/websites.json`);
