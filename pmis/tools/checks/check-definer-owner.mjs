#!/usr/bin/env node
// ARC-19 guard: no SECURITY DEFINER function runs as the database superuser,
// and every writing definer names a caller check. Live mode (DATABASE_URL):
// definer_superuser_owned_count() must be 0 and definer_caller_check_missing()
// must list only names in definer-caller-check-baseline.txt (reviewed internal
// functions; the baseline only shrinks). Static mode: proves the sweep, the
// PUBLIC revokes and the review functions ship in 99999993 and its mirror,
// and that guarded migrations add no writing definer without a caller check.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isGuardedName } from './check-catalogue-patches.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CALLER_CHECK = /\b(app_actor|calc_require_admin|definer_door_guard|arc19_caller_check|[a-z0-9_]*_require(_[a-z0-9_]+)?|[a-z0-9_]*_can_[a-z0-9_]+|[a-z0-9_]+_check_[a-z0-9_]+)\s*\(/i;

export function guardedDefinerProblems(migrationsDir) {
  const problems = [];
  for (const name of readdirSync(migrationsDir).sort()) {
    if (!isGuardedName(name)) continue;
    const file = join(migrationsDir, name, 'migration.sql');
    if (!existsSync(file)) continue;
    const sql = readFileSync(file, 'utf8');
    for (const m of sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\([\s\S]*?AS\s+(\$[a-z_]*\$)([\s\S]*?)\2/gi)) {
      const header = sql.slice(m.index, m.index + m[0].indexOf(m[2]));
      if (!/SECURITY\s+DEFINER/i.test(header + sql.slice(m.index + m[0].length, m.index + m[0].length + 200))) continue;
      if (!/\b(INSERT\s+INTO|UPDATE\s+[\w.]+\s+SET|DELETE\s+FROM)\b/i.test(m[3])) continue;
      if (CALLER_CHECK.test(m[3]) || /--\s*grant-gate:/.test(m[3])) continue;
      problems.push(`${name}: writing SECURITY DEFINER ${m[1]} names no caller check (ARC-19)`);
    }
  }
  return problems;
}

export function staticProblems(read = (p) => readFileSync(join(root, p), 'utf8')) {
  const problems = [];
  const sql = read('apps/api/prisma/migrations/99999993_definer_owner_arc19/migration.sql');
  if (sql !== read('db/sql/99999993_definer_owner_arc19.sql')) problems.push('definer owner migration and mirror differ');
  for (const needle of ['definer_owner_sweep', 'definer_caller_check_missing', 'definer_superuser_owned_count',
    'report_seals_touch', 'repo_event_outbox_track', 'repo_outbox_cleanup', 'REVOKE EXECUTE ON FUNCTION']) {
    if (!sql.includes(needle)) problems.push(`99999993 is missing ${needle}`);
  }
  return problems;
}

function main() {
  const problems = [...staticProblems(), ...guardedDefinerProblems(join(root, 'apps/api/prisma/migrations'))];
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  const url = process.env.DATABASE_URL;
  if (!url) { console.log('definer owner static ok'); return; }
  const q = (sql) => execFileSync('psql', [url, '-At', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' }).trim();
  const superOwned = Number(q('SELECT public.definer_superuser_owned_count()'));
  if (superOwned !== 0) { console.error(`definer owner: ${superOwned} superuser-owned SECURITY DEFINER function(s) executable by sham_app (ARC-19)`); process.exit(1); }
  const baselineFile = join(dirname(fileURLToPath(import.meta.url)), 'definer-caller-check-baseline.txt');
  const baseline = new Set(existsSync(baselineFile)
    ? readFileSync(baselineFile, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean) : []);
  const missing = q('SELECT public.definer_caller_check_missing()').split('\n').filter(Boolean)
    .filter((n) => !baseline.has(n));
  if (missing.length) {
    console.error(`definer owner: writing definer(s) with no caller check: ${missing.join(', ')} (ARC-19)`);
    process.exit(1);
  }
  const publicExec = Number(q('SELECT public.definer_public_execute_count()'));
  if (publicExec !== 0) { console.error(`definer owner: ${publicExec} PUBLIC-executable SECURITY DEFINER function(s) (CORE-15)`); process.exit(1); }
  const kindMissing = q('SELECT public.definer_caller_kind_missing()').split('\n').filter(Boolean);
  if (kindMissing.length) { console.error(`definer owner: wrapped function(s) without declared caller kind: ${kindMissing.join(', ')} (CORE-15)`); process.exit(1); }
  console.log('definer owner ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
