// Lists the data gaps in the published dataset (app/data/shops.json):
//   - shops missing a city ("Other" or empty)
//   - shops missing opening hours (with their website, if any — those are fetchable)
//   - shops missing a website (need discovery; a page cannot fill these)
//   - shops not yet triaged in data/curated.json (new since the last review pass)
// Writes work/gaps.md (human) and work/gaps.json (machine).
//
// With --fetch, also fetches the websites of shops missing hours into work/pages/<id>.txt
// (one request a second, 20s timeout) and records the outcome in work/pages/index.json.
// Gap fills must come from these fetched pages, and every saved value must be backed by a
// quote that appears in the page text — see check.mjs, which re-verifies those quotes.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fetchPage, sleep } from './lib/text.mjs';

const args = process.argv.slice(2);
const doFetch = args.includes('--fetch');

const published = JSON.parse(readFileSync('app/data/shops.json', 'utf8'));
const curated = existsSync('data/curated.json') ? JSON.parse(readFileSync('data/curated.json', 'utf8')) : {};
const shops = published.shops;

const SOCIAL = /(^|\.)(facebook|instagram|youtube|twitter|x|tiktok|linktree|blogspot|wordpress|wix|squarespace|bandcamp)\./i;
const noCity = shops.filter((s) => !s.city || s.city === 'Other');
const noHours = shops.filter((s) => !s.hours);
const noWebsite = shops.filter((s) => !s.website);
const untriaged = shops.filter((s) => !curated[s.id]);
const fillable = noHours.filter((s) => s.website && !SOCIAL.test(s.website));

const where = (s) => `${s.city || '—'}${s.address ? ', ' + s.address : ''}`;
const md = [];
md.push(`# Data gaps — ${shops.length} shops, published ${published.generatedAt.slice(0, 10)}`);
md.push('');
md.push(`## Missing city (${noCity.length})`);
for (const s of noCity) md.push(`- ${s.name} — ${s.address || '(no address)'} — ${s.osmUrl}`);
md.push('');
md.push(`## Missing hours (${noHours.length}) — ${fillable.length} have a fetchable website`);
for (const s of noHours) md.push(`- [${s.id}] ${s.name} — ${where(s)} — ${s.website || '(no website)'}${s.website && SOCIAL.test(s.website) ? ' (social link)' : ''}`);
md.push('');
md.push(`## Missing website (${noWebsite.length}) — discovery needed, not fillable from a page`);
for (const s of noWebsite) md.push(`- [${s.id}] ${s.name} — ${where(s)}`);
md.push('');
md.push(`## Not yet triaged (${untriaged.length}) — new since the last review pass`);
for (const s of untriaged) md.push(`- [${s.id}] ${s.name} — ${where(s)}`);
md.push('');

mkdirSync('work', { recursive: true });
writeFileSync('work/gaps.md', md.join('\n'));
writeFileSync('work/gaps.json', JSON.stringify({ generatedAt: new Date().toISOString(), noCity: noCity.map((s) => s.id), noHours: noHours.map((s) => s.id), noWebsite: noWebsite.map((s) => s.id), untriaged: untriaged.map((s) => s.id) }, null, 1) + '\n');
console.error(`gaps: ${noCity.length} missing city, ${noHours.length} missing hours (${fillable.length} fetchable), ${noWebsite.length} missing website, ${untriaged.length} untriaged`);
console.error('gaps: wrote work/gaps.md and work/gaps.json');

if (doFetch) {
  mkdirSync('work/pages', { recursive: true });
  const index = [];
  for (const s of fillable) {
    const entry = { id: s.id, name: s.name, url: s.website, ok: false };
    const res = await fetchPage(s.website);
    entry.status = res.status;
    entry.finalUrl = res.finalUrl;
    if (res.ok) {
      writeFileSync(`work/pages/${s.id}.txt`, res.text);
      entry.ok = true;
      entry.bytes = res.text.length;
    } else {
      entry.error = res.error;
    }
    index.push(entry);
    console.error(`pages: ${entry.ok ? `ok ${entry.bytes}B` : `FAIL ${entry.error}`} — ${s.name} (${s.website})`);
    await sleep(1000);
  }
  writeFileSync('work/pages/index.json', JSON.stringify(index, null, 1) + '\n');
  const ok = index.filter((e) => e.ok).length;
  console.error(`pages: fetched ${ok}/${index.length} pages into work/pages/`);
}
