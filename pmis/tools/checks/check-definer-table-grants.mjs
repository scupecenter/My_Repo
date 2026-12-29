#!/usr/bin/env node
// ARC-02 gate: every non-superuser SECURITY DEFINER function owner must hold the table verb its body
// uses (FROM/JOIN=SELECT, INSERT INTO, UPDATE, DELETE FROM) and EXECUTE on public functions it calls.
// Privilege checks take the pg_class oid from the JOIN, never the extracted name:
// a body can name a dropped/view/false-positive relation (app_user_delegations,
// ON CONFLICT DO UPDATE SET -> 'set'), and has_table_privilege(owner, 'public.'||tbl)
// raises 'relation does not exist' when the planner evaluates it before the
// existence filter. The JOIN drops those rows without resolving the name.
// Live mode: set DEFINER_GRANTS_DATABASE_URL (or DATABASE_URL) to a migrated database after
// app_grants.sql; the check runs the SQL below through psql and fails on any missing pair.
// Static mode (no URL): proves the wave-0 grant migration and its mirror carry the derived-grant
// block, so the gate cannot silently lose its fixer. Run: node tools/checks/check-definer-table-grants.mjs
//
// ARC-04 alias rule, checked in both modes before anything else: a guarded migration
// (99999991 and up, or a YYYYMMDDHHMM timestamp name -- the same guarded range as
// check-catalogue-patches.mjs) must not name a pre-rename alias role
// pmis_definer / pmis_identity_owner / pmis_reset_owner / pmis_migrator. Main renamed
// those roles to sham_* (8853); a new migration that still creates or grants through an
// alias leaves objects owned by the alias, and a later sham_* definer call then fails
// with permission denied mid-upgrade. Legacy migrations predate the rule and are not
// scanned: applied names and bodies are never edited. Line and block comments are
// stripped first, so a historical note naming the old role does not fail; a string
// literal does, because dynamic SQL naming the alias is a real use.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const MISSING_SQL = `
WITH bodies AS (
  SELECT p.proname, pg_get_userbyid(p.proowner) AS owner, p.prosrc
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
    JOIN pg_roles r ON r.oid = p.proowner AND NOT r.rolsuper
   WHERE p.prosecdef AND p.prokind = 'f'
), refs AS (
  SELECT DISTINCT proname, owner, upper(m[1]) AS verb, lower(m[2]) AS tbl
    FROM bodies b,
         LATERAL regexp_matches(b.prosrc,
           '(?i)\\m(insert\\s+into|update|delete\\s+from|from|join)\\s+(?:only\\s+)?(?:public\\.)?"?([a-z_][a-z0-9_]*)"?', 'g') AS m
), mapped AS (
  SELECT proname, owner,
         CASE WHEN verb LIKE 'INSERT%' THEN 'INSERT'
              WHEN verb LIKE 'DELETE%' THEN 'DELETE'
              WHEN verb = 'UPDATE' THEN 'UPDATE' ELSE 'SELECT' END AS verb, tbl
    FROM refs
)
SELECT proname || ' owner=' || owner || ' missing ' || verb || ' on ' || tbl
  FROM mapped
  JOIN pg_class c ON c.relname = mapped.tbl AND c.relkind IN ('r', 'p')
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
 WHERE NOT has_table_privilege(owner, c.oid, verb)
   AND NOT has_any_column_privilege(owner, c.oid, verb)
UNION ALL
SELECT b.proname || ' owner=' || b.owner || ' missing EXECUTE on ' || p.oid::regprocedure::text
  FROM bodies b,
       LATERAL regexp_matches(b.prosrc, '(?i)(?:public\\.)?([a-z_][a-z0-9_]*)\\s*\\(', 'g') AS m
  JOIN pg_proc p ON p.proname = lower(m[1])
  JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
 WHERE p.prokind = 'f' AND pg_get_userbyid(p.proowner) <> b.owner
   AND NOT has_function_privilege(b.owner, p.oid, 'EXECUTE')
ORDER BY 1`;

export function isGuardedMigrationName(name) {
  if (/^\d{12}_/.test(name)) return true;
  const m = name.match(/^(\d{8})_/);
  if (m && Number(m[1]) >= 99999991) return true;
  // Reserved tail ranges are new migrations, fully guarded (batch 1A
  // 12850-12859, T1 tail 12880-12884 verified free on main and the carriers).
  const r = name.match(/^(128\d\d)_/);
  const n = r ? Number(r[1]) : 0;
  return (n >= 12850 && n <= 12859) || (n >= 12880 && n <= 12884);
}

export function aliasRolesIn(sql) {
  const body = sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, ' ');
  return [...new Set([...body.matchAll(/\bpmis_(?:definer|identity_owner|reset_owner|migrator)\b/g)].map((m) => m[0]))].sort();
}

export function checkGuardedMigrations(dir) {
  const problems = [];
  for (const name of readdirSync(dir).sort()) {
    if (!isGuardedMigrationName(name)) continue;
    const file = join(dir, name, 'migration.sql');
    if (!existsSync(file)) continue;
    const aliases = aliasRolesIn(readFileSync(file, 'utf8'));
    if (aliases.length) {
      problems.push(`${name}: names alias role(s) ${aliases.join(', ')}; use the sham_* role instead (ARC-04)`);
    }
  }
  return problems;
}

function main() {
  const aliasProblems = checkGuardedMigrations(join(root, 'apps/api/prisma/migrations'));
  if (aliasProblems.length) {
    console.error(`alias roles in guarded migrations (${aliasProblems.length}):\n${aliasProblems.join('\n')}`);
    process.exit(1);
  }
  const url = process.env.DEFINER_GRANTS_DATABASE_URL || process.env.DATABASE_URL;
  if (url) {
    const out = execFileSync('psql', [url, '-At', '-v', 'ON_ERROR_STOP=1', '-c', MISSING_SQL], { encoding: 'utf8' });
    const lines = out.split('\n').filter(Boolean);
    if (lines.length) {
      console.error(`definer owner grants missing (${lines.length}):\n${lines.join('\n')}`);
      process.exit(1);
    }
    console.log('definer owner table/callee grants: 0 missing');
  } else {
    const name = '99999984_wave0_definer_grants_settings_mask';
    const mig = readFileSync(join(root, 'apps/api/prisma/migrations', name, 'migration.sql'), 'utf8');
    const mirror = readFileSync(join(root, 'db/sql', `${name}.sql`), 'utf8');
    if (mig !== mirror) { console.error('wave0 grant migration mirror differs'); process.exit(1); }
    for (const needle of ['GRANT SELECT ON public.sso_signin_proofs TO sham_identity_owner',
                          "relkind IN ('r', 'p')", 'has_any_column_privilege', 'GRANT EXECUTE ON FUNCTION %s TO sham_definer']) {
      if (!mig.includes(needle)) { console.error(`wave0 grant migration missing: ${needle}`); process.exit(1); }
    }
    console.log('definer owner grants: static fixer present (set DEFINER_GRANTS_DATABASE_URL for the live check)');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
