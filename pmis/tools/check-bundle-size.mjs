// Bundle size budget (N-021): fails when the gzip size of the main entry or of all scripts of the web build goes over the budget in tools/bundle-budget.json.
// Run after `npm run build` in apps/web: node tools/check-bundle-size.mjs [dist folder]. No dependency: node:fs and node:zlib only.
import { readdirSync, readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const budget = JSON.parse(readFileSync(join(here, 'bundle-budget.json'), 'utf8'));
const dir = join(process.argv[2] ?? join(here, '..', 'apps', 'web', 'dist'), 'assets');
const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
const sizes = files.map((f) => ({ f, gz: gzipSync(readFileSync(join(dir, f)), { level: 9 }).length }));
const entry = sizes.filter((s) => s.f.startsWith('index-')).reduce((a, s) => Math.max(a, s.gz), 0);
const total = sizes.reduce((a, s) => a + s.gz, 0);
const kb = (n) => `${(n / 1024).toFixed(0)} KB`;
console.log(`entry ${kb(entry)} (budget ${kb(budget.entry_gzip_bytes)}), all scripts ${kb(total)} (budget ${kb(budget.total_gzip_bytes)})`);
const over = [];
if (entry > budget.entry_gzip_bytes) over.push('entry');
if (total > budget.total_gzip_bytes) over.push('total');
if (over.length) {
  console.error(`Over the bundle budget: ${over.join(', ')}. Split the code (lazy routes) or, with the owner's agreement, change tools/bundle-budget.json in the same PR and say why.`);
  process.exit(1);
}
