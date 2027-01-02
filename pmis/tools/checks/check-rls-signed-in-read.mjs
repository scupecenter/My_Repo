#!/usr/bin/env node
// ARC-08 guard: signed-in-read classification. Live mode (DATABASE_URL):
// rls_signed_in_read_classification() rows classified 'review' must be named
// in rls-signed-in-read-baseline.txt with a reason, or gain an
// owner/region/permission predicate; 'catalogue' rows are intended. Static
// mode: proves the classification function (relkind r/p only) ships in
// 99999992 and its mirror. The reset-coverage half (ARC-03) lives here too:
// live cat_reset_missing() must list only baseline tables.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export function staticProblems(read = (p) => readFileSync(join(root, p), 'utf8')) {
  const problems = [];
  const rls = read('apps/api/prisma/migrations/99999992_rls_closure_arc08/migration.sql');
  if (rls !== read('db/sql/99999992_rls_closure_arc08.sql')) problems.push('rls closure migration and mirror differ');
  if (!rls.includes('rls_signed_in_read_classification')) problems.push('99999992 is missing rls_signed_in_read_classification');
  if (!/relkind IN \('r', 'p'\)/.test(rls)) problems.push('99999992 classification is not relkind r/p only');
  const cat = read('apps/api/prisma/migrations/99999991_catalogue_tables/migration.sql');
  if (cat !== read('db/sql/99999991_catalogue_tables.sql')) problems.push('catalogue migration and mirror differ');
  if (!cat.includes('cat_reset_missing')) problems.push('99999991 is missing cat_reset_missing');
  return problems;
}
function baseline(name) {
  const file = join(dirname(fileURLToPath(import.meta.url)), name);
  return new Set(existsSync(file)
    ? readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean) : []);
}
function main() {
  const problems = staticProblems();
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  const url = process.env.DATABASE_URL;
  if (!url) { console.log('rls signed-in-read static ok'); return; }
  const q = (sql) => execFileSync('psql', [url, '-At', '-F', '|', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
  const allowed = baseline('rls-signed-in-read-baseline.txt');
  const review = q("SELECT tbl FROM public.rls_signed_in_read_classification() WHERE classification = 'review'")
    .split('\n').filter(Boolean).filter((t) => !allowed.has(t));
  if (review.length) {
    console.error(`rls signed-in-read: unclassified review table(s): ${[...new Set(review)].join(', ')} (ARC-08)`);
    process.exit(1);
  }
  const resetAllowed = baseline('reset-coverage-baseline.txt');
  const missing = q('SELECT public.cat_reset_missing()').split('\n').filter(Boolean)
    .filter((t) => !resetAllowed.has(t));
  if (missing.length) {
    console.error(`reset coverage: table(s) without a cat_reset_table row: ${missing.join(', ')} (ARC-03)`);
    process.exit(1);
  }
  console.log('rls signed-in-read and reset coverage ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
