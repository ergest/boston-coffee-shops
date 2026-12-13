// Re-verifies the evidence behind curated.json gap fills: for every entry with an
// evidence {url, quotes}, refetches the page and asserts each quoted substring still
// appears in the page text. A missing quote means the site changed and the saved value
// should be revisited — nothing is edited automatically; the script only reports.
//
// Pages are not part of every refresh, so this runs on demand:
//   node scripts/check.mjs            verify all evidence entries
//   node scripts/check.mjs <shopId>   verify one shop
// Exit code 1 if any evidence is stale or unreachable, 0 otherwise.
import { existsSync, readFileSync } from 'node:fs';
import { fetchPage } from './lib/text.mjs';

const only = process.argv.slice(2).find((a) => !a.startsWith('--'));
const curated = existsSync('data/curated.json') ? JSON.parse(readFileSync('data/curated.json', 'utf8')) : {};

let stale = 0, checked = 0;
for (const [id, c] of Object.entries(curated)) {
  if (only && id !== only) continue;
  if (!c || !c.evidence || !c.evidence.url || !Array.isArray(c.evidence.quotes)) continue;
  checked++;
  const res = await fetchPage(c.evidence.url);
  if (!res.ok) {
    console.log(`UNREACHABLE ${id} — ${c.evidence.url} (${res.error})`);
    stale++;
    continue;
  }
  const missing = c.evidence.quotes.filter((q) => !res.text.includes(q));
  if (missing.length) {
    console.log(`STALE ${id} — quotes no longer on ${c.evidence.url}:`);
    for (const q of missing) console.log(`  "${q}"`);
    stale++;
  } else {
    console.log(`ok ${id} — ${c.evidence.quotes.length} quote(s) verified on ${c.evidence.url}`);
  }
}
console.log(checked ? `check: ${checked - stale}/${checked} evidence entries verified` : 'check: no evidence entries to verify');
process.exit(stale ? 1 : 0);
