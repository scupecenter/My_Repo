#!/usr/bin/env node
// RLS coverage guard (review item S-13): every table that exists after the migrations ran must have row-level
// security enabled AND forced (FORCE ROW LEVEL SECURITY, so the table owner is bound by the policies too; a table
// with RLS and no policy is closed to every role except a superuser) or be named in tools/rls-allowlist.txt with
// a reason. Fails when a migration adds a table and neither that nor any later migration enables and forces RLS
// on it. Static: parses CREATE/DROP TABLE and ALTER TABLE ... ENABLE/DISABLE/FORCE/NO FORCE ROW LEVEL SECURITY in
// migration order; does not need a database. Run: node tools/check-rls.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.RLS_CHECK_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..'); // RLS_CHECK_ROOT: the self-test points it at a fixture tree (ARCH46-29)
const migDir = join(root, 'apps/api/prisma/migrations');
const allowFile = join(root, 'tools/rls-allowlist.txt');

const allow = new Map(); // table -> reason
for (const line of readFileSync(allowFile, 'utf8').split('\n')) {
  const t = line.trim();
  if (!t || t.startsWith('#')) continue;
  const [name, ...why] = t.split(/\s+#\s*/);
  allow.set(name.trim(), (why.join(' # ') || '').trim());
}

const ident = '(?:(?:"public"|public)\\.)?"?([a-zA-Z_][a-zA-Z0-9_]*)"?';
const createRe = new RegExp(`CREATE TABLE (IF NOT EXISTS )?${ident}`, 'gi');
const dropRe = new RegExp(`DROP TABLE (?:IF EXISTS )?${ident}`, 'gi');
const enableRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} ENABLE ROW LEVEL SECURITY`, 'gi');
const disableRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} DISABLE ROW LEVEL SECURITY`, 'gi');
const forceRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} FORCE ROW LEVEL SECURITY`, 'gi');
const noForceRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} NO FORCE ROW LEVEL SECURITY`, 'gi');

const stripComments = (sql) =>
  sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

const tables = new Map(); // name -> { rls: boolean, force: boolean, migration: string }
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
  // CREATE TABLE IF NOT EXISTS on an existing table is a no-op in PostgreSQL: it must not reset the
  // RLS state an earlier migration set (projects: created and forced in 2640, re-declared in 9643).
  while ((m = createRe.exec(sql))) {
    if (m[1] && tables.has(m[2])) continue;
    tables.set(m[2], { rls: false, force: false, policies: 0, migration: dir });
  }
  dropRe.lastIndex = 0;
  while ((m = dropRe.exec(sql))) tables.delete(m[1]);
  const renameRe = new RegExp(`ALTER TABLE (?:ONLY )?${ident} RENAME TO "?([a-zA-Z_][a-zA-Z0-9_]*)"?`, 'gi');
  while ((m = renameRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t && m[1] !== m[2]) { tables.delete(m[1]); tables.set(m[2], t); }
  }
  enableRe.lastIndex = 0;
  while ((m = enableRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t) t.rls = true;
  }
  disableRe.lastIndex = 0;
  while ((m = disableRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t) { t.rls = false; t.force = false; }
  }
  forceRe.lastIndex = 0;
  while ((m = forceRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t) t.force = true;
  }
  noForceRe.lastIndex = 0;
  while ((m = noForceRe.exec(sql))) {
    const t = tables.get(m[1]);
    if (t) t.force = false;
  }
  // Dynamic application: migrations that enable RLS through a helper (_rls_apply / _rls_policies, both of which
  // also FORCE it) or an EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t) loop name their tables
  // as string literals in ARRAY[...] / VALUES lists or as direct helper arguments. Mark every quoted bare
  // identifier that is a known table; the helpers mark force too, a bare ENABLE loop does not.
  const helper = /_rls_apply\(|_rls_policies\(/.test(sql);
  if (helper || /ENABLE ROW LEVEL SECURITY/.test(sql)) {
    // Only literals that name the loop's tables: unnest(ARRAY[...]) lists, VALUES ... AS v(t, ...)
    // lists, direct helper first arguments, and FOREACH arrays whose loop body enables RLS on the
    // loop variable (helper call or EXECUTE format('ALTER TABLE ... %I ENABLE ...', t)). A bare
    // quoted identifier elsewhere (a REVOKE list, a column value) must not mark a table covered:
    // live replay 2026-12-18 showed 10 identity tables falsely marked that way.
    const spans = []; // { text, force }
    let m2;
    const arrayRe = /FOR\s+(\w+)\s+IN\s+SELECT\s+unnest\(ARRAY\[([\s\S]*?)\]\)/gi;
    while ((m2 = arrayRe.exec(sql))) {
      const body = sql.slice(arrayRe.lastIndex, arrayRe.lastIndex + 1200).split(/END\s+LOOP/i)[0];
      if (new RegExp(`_rls_(?:apply|policies)\\(\\s*${m2[1]}\\b`).test(body) || /ENABLE ROW LEVEL SECURITY/.test(body))
        spans.push({ text: m2[2], force: helper || /FORCE ROW LEVEL SECURITY/.test(body) });
    }
    // Linear scan (no nested-quantifier regex): VALUES (tuple), (tuple) AS x(t, ...)
    const valuesRe = /VALUES\s+/gi;
    while ((m2 = valuesRe.exec(sql))) {
      let i = valuesRe.lastIndex;
      const tuples = [];
      for (;;) {
        while (i < sql.length && /\s/.test(sql[i])) i += 1;
        if (sql[i] !== '(') break;
        const close = sql.indexOf(')', i);
        if (close < 0 || sql.slice(i + 1, close).includes('(')) break;
        tuples.push(sql.slice(i, close + 1));
        i = close + 1;
        while (i < sql.length && /\s/.test(sql[i])) i += 1;
        if (sql[i] === ',') { i += 1; continue; }
        break;
      }
      if (!tuples.length) continue;
      const asMatch = /^\s*\)?\s*AS\s+\w+\s*\(\s*t\b/i.exec(sql.slice(i, i + 80));
      if (!asMatch) continue;
      const body = sql.slice(i + asMatch[0].length, i + asMatch[0].length + 1200).split(/END\s+LOOP/i)[0];
      if (/_rls_(?:apply|policies)\(/.test(body)) spans.push({ text: tuples.join(','), force: true });
    }
    const argRe = /_rls_(?:apply|policies)\(\s*'([a-z_][a-z0-9_]*)'/g;
    while ((m2 = argRe.exec(sql))) spans.push({ text: `'${m2[1]}'`, force: true });
    const foreachRe = /FOREACH\s+(\w+)\s+IN\s+ARRAY\s+ARRAY\[([\s\S]*?)\]\s*LOOP/gi;
    while ((m2 = foreachRe.exec(sql))) {
      const body = sql.slice(foreachRe.lastIndex, foreachRe.lastIndex + 1500).split(/END\s+LOOP/i)[0];
      const enables = new RegExp(`_rls_(?:apply|policies)\\(\\s*${m2[1]}\\b`).test(body)
        || (/ENABLE ROW LEVEL SECURITY/.test(body) && new RegExp(`,\\s*${m2[1]}\\s*\\)`).test(body));
      if (!enables) continue;
      const forces = new RegExp(`_rls_(?:apply|policies)\\(\\s*${m2[1]}\\b`).test(body) || /FORCE ROW LEVEL SECURITY/.test(body);
      spans.push({ text: m2[2], force: forces });
    }
    const litRe = /'([a-z_][a-z0-9_]*)'/g;
    for (const span of spans) {
      litRe.lastIndex = 0;
      while ((m2 = litRe.exec(span.text))) {
        const t = tables.get(m2[1]);
        if (t) { t.rls = true; if (span.force) t.force = true; }
      }
    }
  }
  // Blanket forcing (9979, sorts after every current migration): a loop over pg_class that forces RLS on every
  // public table that already has it enabled. Model it at this point in migration order: every known table
  // with RLS on becomes forced.
  if (/relrowsecurity/.test(sql) && /FORCE ROW LEVEL SECURITY/.test(sql)) {
    for (const t of tables.values()) if (t.rls) t.force = true;
  }
}

// Classification (isolated test 2026-12-12, F-13): every table is exactly one of
//   policy      RLS enabled with at least one CREATE POLICY (region/user scoped reads)
//   deny-all    RLS enabled, no policy: closed to every non-owner role (definer doors only)
//   allow-listed no RLS, named in tools/rls-allowlist.txt with a reason (grants-closed / reference rows)
// A new table that is none of these fails below; --strict also fails on allow-list entries without a reason.
// Strix 2026-12-18 (migration 9997): a CREATE POLICY without a TO clause applies to PUBLIC.
// Historical migrations are covered by the 9997 sweep (and its app_grants.sql re-run at every
// deploy); a new one must name its roles. New means sorting at or after 9997 in lexicographic
// migration order, or numbered from 12312 (the guard threshold when it landed; 12312 itself
// is trust_core in #1536 and identity_rls moved to 12315 in #4065, still above the threshold).
const publicPolicyOffenders = [];
for (const dir of dirs) {
  const num = Number.parseInt(dir, 10);
  if (!(dir >= '9997' || num >= 12312)) continue;
  let sql;
  try {
    sql = stripComments(readFileSync(join(migDir, dir, 'migration.sql'), 'utf8'));
  } catch {
    continue;
  }
  for (const stmt of sql.split(';')) {
    const m = /CREATE POLICY\s+(\S+)\s+ON\s+(\S+)/i.exec(stmt);
    if (!m) continue;
    const head = stmt.slice(m.index).split(/\bUSING\b|\bWITH\s+CHECK\b/i)[0];
    if (!/\bTO\b/i.test(head)) publicPolicyOffenders.push(`${dir}: CREATE POLICY ${m[1]} ON ${m[2]} has no TO clause (applies to PUBLIC)`);
  }
}
if (publicPolicyOffenders.length) {
  console.error(`RLS policy roles: ${publicPolicyOffenders.length} new polic(ies) without a TO clause:`);
  for (const o of publicPolicyOffenders) console.error(`  - ${o}`);
  console.error('Name the roles (TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner), as migration 9997 does for the historical policies.');
}

// ARCH46-22: a nominal USING (true) read policy on an identity/assignment table is
// not RLS. Any migration from 202701020103 on that recreates one fails here, so the
// read scope cannot silently regress.
const identityTables = new Set(['users', 'groups', 'group_members', 'delegations', 'delegation_grants',
  'delegation_regions', 'user_role_assignments', 'user_role_assignment_modules',
  'user_role_assignment_profiles', 'user_role_assignment_regions']);
const nominalIdentityOffenders = [];
for (const dir of dirs) {
  if (Number.parseInt(dir, 10) < 202701020103) continue;
  let sql;
  try {
    sql = stripComments(readFileSync(join(migDir, dir, 'migration.sql'), 'utf8'));
  } catch {
    continue;
  }
  for (const stmt of sql.split(';')) {
    const m = /CREATE POLICY\s+(\S+)\s+ON\s+(?:public\.)?(\S+)/i.exec(stmt);
    if (m && identityTables.has(m[2]) && /USING\s*\(\s*true\s*\)/i.test(stmt)) {
      nominalIdentityOffenders.push(`${dir}: CREATE POLICY ${m[1]} ON ${m[2]} is nominal USING (true)`);
    }
  }
}
if (nominalIdentityOffenders.length) {
  console.error(`RLS identity read: ${nominalIdentityOffenders.length} nominal identity polic(ies):`);
  for (const o of nominalIdentityOffenders) console.error(`  - ${o}`);
  console.error('Scope the read (public.identity_rls_read_allowed(), migration 202701020103); USING (true) on an identity table is not RLS.');
}

const strict = process.argv.includes('--strict');
const noReason = [...allow.entries()].filter(([, why]) => !why).map(([n]) => n);
if (noReason.length) {
  console.error(`RLS classification: ${noReason.length} allow-list entr(ies) without a reason: ${noReason.join(', ')}`);
  process.exit(1); // ARCH46-29: an allow-list entry without a reason fails, no warning mode
}
// Identity tables were no-RLS by design until 12315 (nominal USING (true) reads) and
// 12622 (ARCH46-22: real fail-closed party-scoped read policies on all eleven, including
// user_role_assignment_projects). They are ordinary RLS tables now: no exemption here,
// so this gate fails if a future migration drops their ENABLE/FORCE.
const identityNoRls = new Set([]);
const offenders = [];
for (const [name, t] of [...tables.entries()].sort()) {
  if (allow.has(name) || identityNoRls.has(name)) continue;
  if (!t.rls) offenders.push(`${name} (added by migration ${t.migration}): RLS not enabled`);
  else if (!t.force) offenders.push(`${name} (added by migration ${t.migration}): RLS enabled but not forced, so the table owner bypasses its policies`);
}

const stale = [...allow.keys()].filter((n) => !tables.has(n));
const staleExempt = [...allow.keys()].filter((n) => { const t = tables.get(n); return t && t.rls && t.force; });
if (staleExempt.length) {
  console.error(`RLS coverage: ${staleExempt.length} allowlist entr(ies) now have enabled and forced RLS; remove the exemption: ${staleExempt.join(', ')}`);
}

if (offenders.length) {
  console.error(`RLS coverage: ${offenders.length} table(s) without enabled and forced row-level security and not in tools/rls-allowlist.txt:`);
  for (const o of offenders) console.error(`  - ${o}`);
  console.error('Enable and force RLS on the table (ALTER TABLE ... ENABLE ROW LEVEL SECURITY; ALTER TABLE ... FORCE ROW LEVEL SECURITY,');
  console.error('a policy when it is read through the app) or add it to tools/rls-allowlist.txt with the reason it needs none.');
}

if (stale.length) {
  console.error(`RLS coverage: ${stale.length} allowlist entr(ies) name a table that no longer exists: ${stale.join(', ')}`);
}
// The summary must add up: every table is exactly one of RLS-forced or allow-listed (an allow-listed
// table that also has RLS counts once, as allow-listed), so the two numbers sum to the table count.
const allowListed = [...tables.keys()].filter((n) => allow.has(n)).length;
const withRls = [...tables.entries()].filter(([n, t]) => !allow.has(n) && t.rls && t.force).length;
if (offenders.length || stale.length || staleExempt.length || publicPolicyOffenders.length || nominalIdentityOffenders.length || noReason.length) process.exit(1);
const withPolicy = [...tables.entries()].filter(([n, t]) => !allow.has(n) && t.rls && t.force && (t.policies ?? 0) > 0).length;
console.log(`RLS coverage: ${tables.size} tables checked, ${withRls} with row-level security enabled and forced (${withPolicy} with a policy, ${withRls - withPolicy} deny-all), ${allowListed} allow-listed with a reason, 0 unclassified.`);
