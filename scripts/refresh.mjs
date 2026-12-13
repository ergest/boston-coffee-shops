// One command to refresh the data: fetch from Overpass, then export to app/data/.
//   node scripts/refresh.mjs                fetch + export, removes work/ afterwards
//   node scripts/refresh.mjs --keep         keep work/ (fetched pages, for debugging)
//   node scripts/refresh.mjs --force        publish even if the gate complains
//   node scripts/refresh.mjs --fetch-only   fetch without exporting
//   OVERPASS=https://my/instance node scripts/refresh.mjs   use your own Overpass endpoint
import { rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const args = process.argv.slice(2);
const run = (script, extra = []) => {
  const r = spawnSync(process.execPath, [`scripts/${script}`, ...extra], { stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
};

run('fetch.mjs');
if (!args.includes('--fetch-only')) run('export.mjs', args);
if (!args.includes('--keep') && !args.includes('--fetch-only')) rmSync('work', { recursive: true, force: true });
console.error('refresh: done. Commit app/data/ to publish.');
