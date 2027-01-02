#!/usr/bin/env node
// EXC-2488 guard: project isolation covers definer doors and later tables.
// Static mode proves the guard/sweep/report migration and its mirror ship, and
// that a guarded migration adding a site- or project-bound table applies the
// project_isolation policy (directly or via project_isolation_sweep()), and a
// guarded writing SECURITY DEFINER door over such rows calls the isolation
// guard (app_project_isolation_require_project/_site) or a 9432 visible helper.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const MIGRATION = '202701021830_definer_project_isolation';
const GUARD_CALL = /\b(app_project_isolation_require_(?:project|site)|app_project_visible|app_site_project_visible)\s*\(/i;

export function guardedIsolationProblems(migrationsDir) {
  const problems = [];
  for (const name of readdirSync(migrationsDir).sort()) {
    if (!/^\d{12}_/.test(name) || name <= MIGRATION) continue; // only timestamp migrations after the guard exists
    const file = join(migrationsDir, name, 'migration.sql');
    if (!existsSync(file)) continue;
    const sql = readFileSync(file, 'utf8');
    for (const m of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?(\w+)\s*\(([\s\S]*?)\n\);/gi)) {
      if (!/\b(site_id|project_id)\s+uuid\b/i.test(m[2])) continue;
      if (/project_isolation_sweep\s*\(/i.test(sql) || /CREATE\s+POLICY\s+project_isolation\b/i.test(sql)) continue;
      problems.push(`${name}: table ${m[1]} is site/project-bound but adds no project_isolation policy or sweep call (EXC-2488)`);
    }
    for (const m of sql.matchAll(/CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?(\w+)\s*\([\s\S]*?AS\s+(\$[a-z_]*\$)([\s\S]*?)\2/gi)) {
      const header = sql.slice(m.index, m.index + m[0].indexOf(m[2]));
      if (!/SECURITY\s+DEFINER/i.test(header + sql.slice(m.index + m[0].length, m.index + m[0].length + 200))) continue;
      if (!/\b(INSERT\s+INTO|UPDATE\s+[\w.]+\s+SET|DELETE\s+FROM)\b/i.test(m[3])) continue;
      if (!/\b(site_id|project_id)\b/i.test(m[3])) continue;
      if (GUARD_CALL.test(m[3])) continue;
      problems.push(`${name}: writing SECURITY DEFINER ${m[1]} touches site/project rows with no project isolation guard (EXC-2488)`);
    }
  }
  return problems;
}

export function staticProblems(read = (p) => readFileSync(join(root, p), 'utf8')) {
  const problems = [];
  const sql = read(`apps/api/prisma/migrations/${MIGRATION}/migration.sql`);
  if (sql !== read(`db/sql/${MIGRATION}.sql`)) problems.push('definer project isolation migration and mirror differ');
  for (const needle of ['app_project_isolation_require_project', 'app_project_isolation_require_site',
    'project_isolation_sweep', 'definer_project_isolation_report', 'FORCE ROW LEVEL SECURITY',
    'REVOKE ALL ON FUNCTION', 'AS RESTRICTIVE']) {
    if (!sql.includes(needle)) problems.push(`${MIGRATION} is missing ${needle}`);
  }
  if (/USING\s*\(\s*true\s*\)/i.test(sql)) problems.push(`${MIGRATION} must not add a permissive-true policy`);
  return problems;
}

function main() {
  const problems = [...staticProblems(), ...guardedIsolationProblems(join(root, 'apps/api/prisma/migrations'))];
  if (problems.length) { problems.forEach((p) => console.error(p)); process.exit(1); }
  console.log('project isolation static ok');
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
