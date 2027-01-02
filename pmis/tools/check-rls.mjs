#!/usr/bin/env node
// RLS coverage guard (review item S-13): every table that exists after the migrations ran must have row-level
// security enabled (with or without a policy; a table with RLS and no policy is closed to every non-owner role) or be
// named in tools/rls-allowlist.txt with a reason. Fails when a migration adds a table and neither that nor any later
// migration enables RLS on it. Static: parses CREATE/DROP TABLE and ALTER TABLE ... ENABLE/DISABLE ROW LEVEL SECURITY
// in migration order; does not need a database. Run: node tools/check-rls.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migDir = join(root, 'apps/api/prisma/migrations');
const allowFile = join(root, 'tools/rls-allowlist.txt');

const allow = new Map(); // table -> reason
for (const line of readFileSync(allowFile, 'utf8').split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const [name, ...why] = t.split(/\s+#\s*/);
  allow.set(name.trim(), (why.join(' # ') || '').trim());
}

const ident = '(?:public\\.)?"?([a-zA-Z_][a-zA-Z0-9_]*)"?';
const createRe = new RegExp(`CREATE TABLE (?:IF NOT EXISTS )?${ident}`, 'gi');
const dropRe = new RegExp(`DROP TABLE (?:IF EXISTS )?${ident}`, 'gi');
const enableRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} ENABLE ROW LEVEL SECURITY`, 'gi');
const disableRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} DISABLE ROW LEVEL SECURITY`, 'gi');

const stripComments = (sql) =>
  sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

const tables = new Map(); // name -> { rls: boolean, migration: string }
const dirs = readdirSync(migDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.endsWith('_squash_rollback'))
  .map((d) => d.name)
  .sort();
for (const dir of dirs) {
  const file = join(migDir, dir, 'migration.sql');
  let sql;
  try {
    sql = stripComments(readFileSync(file, 'utf8'));
  } catch {
    continue;
  }
  let m;
  createRe.lastIndex = 0;
  while ((m = createRe.exec(sql))) tables.set(m[1], { rls: false, migration: dir });
  dropRe.lastIndex = 0;
  while ((m = dropRe.exec(sql))) tables.delete(m[1]);
  enableRe.lastIndex = 0;
  while ((m = enableRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t) t.rls = true;
  }
  disableRe.lastIndex = 0;
  while ((m = disableRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t) t.rls = false;
  }
  // Dynamic application: migrations that enable RLS through a helper (_rls_apply / _rls_policies) or an
  // EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t) loop name their tables as string literals in
  // ARRAY[...] / VALUES lists or as direct helper arguments. Mark every quoted bare identifier that is a known table.
  if (/_rls_apply\(|_rls_policies\(|ENABLE ROW LEVEL SECURITY', t\)/.test(sql)) {
    const litRe = /'([a-z_][a-z0-9_]*)'/g;
    while ((m = litRe.exec(sql))) {
      const t = tables.get(m[1]);
      if (t) t.rls = true;
    }
  }
}

// Classification (isolated test 2026-12-12, F-13): every table is exactly one of
//   policy      RLS enabled with at least one CREATE POLICY (region/user scoped reads)
//   deny-all    RLS enabled, no policy: closed to every non-owner role (definer doors only)
//   allow-listed no RLS, named in tools/rls-allowlist.txt with a reason (grants-closed / reference rows)
// A new table that is none of these fails below; --strict also fails on allow-list entries without a reason.
const strict = process.argv.includes('--strict');
const noReason = [...allow.entries()].filter(([, why]) => !why).map(([n]) => n);
if (noReason.length) {
  console.error(`RLS classification: ${noReason.length} allow-list entr(ies) without a reason: ${noReason.join(', ')}`);
  if (strict) process.exit(1);
}
const offenders = [];
for (const [name, t] of [...tables.entries()].sort()) {
  if (t.rls) continue;
  if (allow.has(name)) continue;
  offenders.push(`${name} (added by migration ${t.migration})`);
}

if (offenders.length) {
  console.error(`RLS coverage: ${offenders.length} table(s) without row-level security and not in tools/rls-allowlist.txt:`);
  for (const o of offenders) console.error(`  - ${o}`);
  console.error('Enable RLS on the table (ALTER TABLE ... ENABLE ROW LEVEL SECURITY, a policy when it is read through the app)');
  console.error('or add it to tools/rls-allowlist.txt with the reason it needs none.');
  process.exit(1);
}

const stale = [...allow.keys()].filter((n) => !tables.has(n));
if (stale.length) {
  console.error(`RLS coverage: ${stale.length} allowlist entr(ies) name a table that no longer exists: ${stale.join(', ')}`);
  process.exit(1);
}
const withRls = [...tables.values()].filter((t) => t.rls).length;
console.log(`RLS coverage: ${tables.size} tables checked, ${withRls} with row-level security (policy or deny-all), ${allow.size} allow-listed with a reason, 0 unclassified.`);
