#!/usr/bin/env node
// ARC-03 / ARC-09 guard: catalogue entries are rows, not patched function text.
//
// A migration numbered in the Wave 1A sweep range (99999991 and up, 8 digits) or
// named with a YYYYMMDDHHMM timestamp must not:
//   1. read a stored function definition (pg_get_functiondef / prosrc) and EXECUTE
//      a patched copy of it -- add a cat_* row through the writer functions of
//      99999991_catalogue_tables instead. Reviewed exceptions are listed, one
//      migration name per line, in tools/checks/catalogue-patch-exceptions.txt.
//   2. use SAVEPOINT / ROLLBACK TO SAVEPOINT inside PL/pgSQL (ARC-09,
//      10381_register_bulk_patch): not allowed there; use a nested
//      BEGIN ... EXCEPTION block per unit of work.
//   3. add an enum value and use it in the same migration (ARC-09, 4034_*/4833_*):
//      PostgreSQL refuses the new value in the transaction that adds it; split the
//      ADD VALUE into its own earlier migration.
// Older migrations predate the rule and are not scanned: applied names and bodies
// are never edited. Run from the repository root:
//   node pmis/tools/checks/check-catalogue-patches.mjs [migrations-dir]
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export function isGuardedName(name) {
  if (/^\d{12}_/.test(name)) return true;
  const m = name.match(/^(\d{8})_/);
  if (m && Number(m[1]) >= 99999991) return true;
  // Reserved tail ranges are new migrations, fully guarded: batch 1A
  // 12850-12859 and T1 tail 12880-12884 (verified free on main/carriers).
  const r = name.match(/^(12\d\d\d)_/);
  const n = r ? Number(r[1]) : 0;
  return (n >= 12850 && n <= 12859) || (n >= 12880 && n <= 12884)
    || (n >= 12930 && n <= 12939);
}

export function defectsIn(name, sql) {
  const out = [];
  const body = sql.replace(/--[^\n]*/g, ' ');
  // Reading prosrc names only (caller-check inventory) is not patching; the
  // defect is executing text derived from a stored definition.
  if ((/pg_get_functiondef/i.test(body) && /\bEXECUTE\b/i.test(body))
      || /\bEXECUTE\b[^;]*\bprosrc\b/i.test(body)) {
    out.push(`${name}: reads a stored function definition and EXECUTEs a patched copy; add a cat_* catalogue row instead (ARC-03)`);
  }
  if (/\b(SAVEPOINT|ROLLBACK\s+TO\s+(SAVEPOINT\s+)?\w+)/i.test(body)) {
    out.push(`${name}: SAVEPOINT is not allowed in PL/pgSQL; use a nested BEGIN ... EXCEPTION block (ARC-09)`);
  }
  const added = [...body.matchAll(/ALTER\s+TYPE\s+[\w".]+\s+ADD\s+VALUE\s+(?:IF\s+NOT\s+EXISTS\s+)?'([^']+)'/gi)]
    .map((m) => m[1]);
  for (const value of added) {
    const uses = body.split(`'${value}'`).length - 1;
    if (uses > 1) {
      out.push(`${name}: enum value '${value}' is added and used in the same migration; split the ADD VALUE into its own migration (ARC-09)`);
    }
  }
  // ARC-09 section D: INSERT INTO settings without updated_at (10262/10263/10303).
  for (const m of body.matchAll(/INSERT\s+INTO\s+(?:public\.)?settings\s*\(([^)]*)\)/gi)) {
    if (!/\bupdated_at\b/i.test(m[1])) {
      out.push(`${name}: INSERT INTO settings without updated_at; add updated_at = now() (ARC-09)`);
    }
  }
  // ARC-08/#4505: touching a table another carrier may drop needs a
  // to_regclass guard in the same migration, or app_grants stops mid-file.
  const bodyNoStrings = body.replace(/'[^']*'/g, "''");
  if (/\boutbound_deliveries\b/i.test(bodyNoStrings) && !/to_regclass\s*\(\s*'public\.outbound_deliveries'\s*\)/i.test(body)) {
    out.push(`${name}: names outbound_deliveries without a to_regclass('public.outbound_deliveries') guard (ARC-08)`);
  }
  // ARC-04: a guarded migration naming a pre-rename alias role leaves objects
  // owned by the alias and stops a later upgrade mid-way; use sham_*.
  const aliases = [...new Set([...body.matchAll(/\bpmis_(?:definer|identity_owner|reset_owner|migrator)\b/g)].map((m) => m[0]))];
  if (aliases.length) {
    out.push(`${name}: names alias role(s) ${aliases.join(', ')}; use the sham_* role instead (ARC-04)`);
  }
  // ARC-09 section D (3060_job_engine): a cadence check naming 'minutely'
  // without 'minutes' rejects the rows main already holds.
  if (/'minutely'/.test(body) && !/'minutes'/.test(body)) {
    out.push(`${name}: cadence 'minutely' without 'minutes'; add 'minutes' and map minutely to it (ARC-09)`);
  }
  // ARC-09 quoting class: an unbalanced dollar-quote tag cannot compile.
  const tags = [...body.matchAll(/\$[a-z_]*\$/gi)].map((m) => m[0].toLowerCase());
  const counts = new Map();
  for (const t of tags) counts.set(t, (counts.get(t) ?? 0) + 1);
  for (const [tag, n] of counts) {
    if (n % 2 !== 0) out.push(`${name}: unbalanced dollar quote ${tag} (${n} occurrence(s)); the migration cannot compile (ARC-09)`);
  }
  // ARC-08: a new public table must enable RLS in the same migration, or the
  // integrated sweep inherits another app-readable table without policies.
  for (const m of body.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?("?[a-z_][a-z0-9_]*"?)/gi)) {
    const tbl = m[1].replace(/"/g, '');
    const rls = new RegExp(`ALTER\\s+TABLE\\s+(?:public\\.)?${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i');
    if (!rls.test(body)) {
      out.push(`${name}: CREATE TABLE ${tbl} without ENABLE ROW LEVEL SECURITY in the same migration (ARC-08)`);
    }
  }
  // ARC-19: no new function may be executable by PUBLIC.
  if (/GRANT\s+EXECUTE\s+ON\s+FUNCTION[^;]*\bTO\s+PUBLIC\b/i.test(body)) {
    out.push(`${name}: GRANT EXECUTE ... TO PUBLIC; grant the app role by name instead (ARC-19)`);
  }
  return out;
}

export function checkMigrations(dir, exceptions = new Set()) {
  const problems = [];
  for (const name of readdirSync(dir).sort()) {
    if (!isGuardedName(name) || exceptions.has(name)) continue;
    const file = join(dir, name, 'migration.sql');
    if (!existsSync(file)) continue;
    problems.push(...defectsIn(name, readFileSync(file, 'utf8')));
  }
  return problems;
}

function main() {
  const dir = process.argv[2] || join(here, '..', '..', 'apps', 'api', 'prisma', 'migrations');
  const excFile = join(here, 'catalogue-patch-exceptions.txt');
  const exceptions = new Set(
    existsSync(excFile)
      ? readFileSync(excFile, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
      : [],
  );
  const problems = checkMigrations(dir, exceptions);
  if (problems.length) {
    problems.forEach((p) => console.error(p));
    process.exit(1);
  }
  console.log('catalogue patches ok');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
