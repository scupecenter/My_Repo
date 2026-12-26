#!/usr/bin/env node
// Portfolio single-owner guard (item 2): pmo_portfolios is the one portfolio
// model; project_portfolios is a read adapter only. Any INSERT/UPDATE/DELETE
// against project_portfolios fails CI, so a second write path (duplicate
// Portfolio writes) cannot return. Reads stay allowed.
//
// Scope: API source (apps/api/src, TypeScript) plus SQL everywhere under
// pmis/ outside it (db/sql mirrors, prisma migrations, seed and tool SQL),
// so a write cannot move from TypeScript into a migration or a .sql file to
// escape the guard. Historical migrations are immutable and predate the
// single-owner rule (9343 seeded project_portfolios while it was still the
// table), so SQL migration files sorting before 999987 in lexicographic
// migration order -- the same threshold check-rls.mjs uses for item 8 -- are
// grandfathered; every migration at or after 999987, and every non-migration
// .sql file, is enforced.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const writeRe = /\b(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|MERGE\s+INTO)\s+(?:ONLY\s+)?(?:"?public"?\.)?"?project_portfolios"?\b/i;
const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'build', '.next', 'coverage']);
// A migration SQL file carries its order in its name: db/sql/999987_*.sql or
// prisma/migrations/999987_*/migration.sql. Anything else is not a migration.
const migrationOrder = (rel) => {
  const parts = rel.split(sep);
  const base = parts[parts.length - 1];
  const named = /^(\d{4,})[_-]/.exec(base);
  if (named) return named[1];
  const dir = /^(\d{4,})[_-]/.exec(parts[parts.length - 2] ?? '');
  return dir ? dir[1] : null;
};
const offenders = [];
let scanned = 0;
const walk = (dir) => {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) walk(join(dir, e.name));
      continue;
    }
    const p = join(dir, e.name);
    const rel = relative(root, p);
    const inApiSrc = rel.startsWith(join('apps', 'api', 'src') + sep);
    const isSql = e.name.endsWith('.sql');
    if (!isSql && !(inApiSrc && e.name.endsWith('.ts'))) continue;
    if (isSql) {
      const order = migrationOrder(rel);
      if (order !== null && order < '999987') continue; // historical, immutable
    }
    scanned += 1;
    const text = readFileSync(p, 'utf8');
    // SQL comment lines are prose, not a write path.
    const code = isSql ? text.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n') : text;
    if (writeRe.test(code)) offenders.push(rel);
  }
};
walk(root);
if (offenders.length) {
  console.error(`Portfolio guard: ${offenders.length} file(s) write project_portfolios (read adapter only; write pmo_portfolios):`);
  for (const o of offenders) console.error(`  - ${o}`);
  process.exit(1);
}
console.log(`Portfolio guard: 0 writes to project_portfolios in ${scanned} scanned file(s) (apps/api/src TypeScript + SQL at/after migration 999987 and non-migration SQL; pmo_portfolios is the single write owner).`);
