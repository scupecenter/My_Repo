#!/usr/bin/env node
// Database grant gate (security review v3, 2026-12-08). Two rules, checked statically over the migrations in order:
//  1. A table without row-level security (allow-listed in tools/rls-allowlist.txt) must also lose its write grants:
//     db/sql/app_grants.sql grants every table to sham_app (pmis_app is the NOLOGIN alias whose rights flow to it), so an allow-list entry alone leaves the table writable.
//     Pass: a REVOKE of INSERT/UPDATE/DELETE (or ALL) on the table FROM sham_app, pmis_app (both roles) in app_grants.sql.
//  2. A SECURITY DEFINER function that writes (INSERT / UPDATE / DELETE) must check its caller in its body
//     (app_actor(), the signed context, an admin/right/region helper). Pass: such a call, the comment
//     "-- grant-gate: <reason>" in the body for a reviewed internal function, or a later door-patch migration
//     (the 9487/9998 pattern: bodies patched in place on their stored text) listing the name in a
//     "-- definer-door-patch: name,..." comment. A still later redefinition without a check flags it again.
//  3. Every SECURITY DEFINER function sets search_path (CWE-426).
//  5. A table REVOKE from pmis_app must also name sham_app (SWEEP-3490-DUAL-REVOKE). app_grants.sql grants the blanket rights directly
//     to sham_app, so a REVOKE that names only pmis_app leaves sham_app's own grant in place. Applies to db/sql/app_grants.sql and every
//     migration; statements already on main are in the baseline as revoke_single_role:<file>:<hash>. Function, schema and sequence
//     REVOKEs are not checked (those rights reach sham_app through the pmis_app membership, which the REVOKE does remove).
//  4. Every table named in a REVOKE of app_grants.sql exists after the migrations: the file runs after GRANT ... ON ALL
//     TABLES, so a REVOKE on a renamed or dropped table stops it with the broad grant already applied (fail open).
//     A rename done by a DO block through EXECUTE format('ALTER TABLE ... RENAME TO %I', pg_temp.map(name)) is followed too
//     (dynamicTableRenames: the block's `pat` constant plus the plain rules of its map function), e.g. 7500_generic_register_names.
// Findings already on main are listed in tools/checks/db-grants-baseline.txt; only new ones count. New rule 2 findings
// are warnings until the open-PR backlog is triaged; pass --strict to fail on them too. Remove a line
// from the baseline when you fix it (stale lines are reported, not failed). Run: node tools/checks/check-db-grants.mjs
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.env.DB_GRANTS_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..'); // DB_GRANTS_ROOT: the self-test points it at a fixture tree
const migDir = join(root, 'apps/api/prisma/migrations');
const strip = (s) => s.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
const read = (p) => readFileSync(join(root, p), 'utf8');
const list = (p) => new Set(read(p).split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean));

const allow = list('tools/rls-allowlist.txt');
const baseline = list('tools/checks/db-grants-baseline.txt');

// Rule 1: allow-listed tables that keep write grants.
const grantsSql = strip(read('db/sql/app_grants.sql'));
const narrowed = new Set();
const topLevel = new Set(); // REVOKEs at column 0 run unguarded; an indented one sits in a DO block that may check to_regclass first
for (const m of grantsSql.matchAll(/^([ \t]*)REVOKE\s+([A-Z, ]+?)\s+ON\s+(?:TABLE\s+)?([\w\s,."]+?)\s+FROM\s+(?=[^;]*\bsham_app\b)(?=[^;]*\bpmis_app\b)/gim)) {
  if (!/\bALL\b|INSERT|UPDATE|DELETE/i.test(m[2])) continue;
  for (const t of m[3].split(',')) {
    const name = t.trim().replace(/^public\./, '').replace(/"/g, '');
    narrowed.add(name);
    if (!m[1]) topLevel.add(name);
  }
}

// Dynamic table renames (7500_generic_register_names style). Returns [oldName, newName] pairs for the tables the block would rename.
// The map function (pg_temp.NAME(s text, ...) ... $tag$ body $tag$) holds ordered `v := regexp_replace(v, 'pattern', 'replacement', 'g');`
// rules; its last `ELSE` branch is the plain-ASCII branch that table names take. The block's `pat CONSTANT text := '...'` selects the tables.
function dynamicTableRenames(raw, known) {
  if (!/ALTER\s+TABLE\s+public\.%I\s+RENAME\s+TO\s+%I/i.test(raw)) return [];
  const mapName = /ALTER\s+TABLE\s+public\.%I\s+RENAME\s+TO\s+%I'\s*,[^;]*?pg_temp\.(\w+)\s*\(/i.exec(raw)?.[1];
  const pat = /\bpat\s+CONSTANT\s+text\s*:=\s*'((?:[^']|'')*)'/i.exec(raw)?.[1]?.replace(/''/g, "'");
  if (!mapName || !pat) return [];
  const fn = new RegExp(`FUNCTION\\s+pg_temp\\.${mapName}\\s*\\([\\s\\S]*?AS\\s+(\\$\\w*\\$)([\\s\\S]*?)\\1`, 'i').exec(raw);
  if (!fn) return [];
  const lines = fn[2].split('\n');
  let from = -1;
  lines.forEach((l, i) => { if (/^\s*ELSE\s*$/i.test(l)) from = i; });
  if (from < 0) return [];
  const rules = [];
  for (const l of lines.slice(from + 1)) {
    if (/^\s*END\s+IF\b/i.test(l)) break;
    const m = /regexp_replace\(\s*v\s*,\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'\s*,\s*'g'\s*\)/i.exec(l);
    if (m) rules.push([m[1].replace(/''/g, "'"), m[2].replace(/''/g, "'")]);
  }
  if (rules.length === 0) return [];
  let selector;
  try {
    selector = new RegExp(pat, 'i');
  } catch {
    return [];
  }
  const out = [];
  for (const t of known) {
    if (!selector.test(t)) continue;
    let v = t;
    try {
      for (const [a, b] of rules) v = v.replace(new RegExp(a, 'g'), b.replace(/\\(\d)/g, '$$$1'));
    } catch {
      continue;
    }
    if (v !== t) out.push([t, v.toLowerCase()]);
  }
  return out;
}
const findings = [];
for (const t of allow) if (!narrowed.has(t)) findings.push(`table:${t}`);

// Rule 2: writing SECURITY DEFINER functions with no caller check (latest definition of each name wins).
// Helper names may carry digits (plc22_initiation_actor, plc15_require, perf57_require,
// ai48_require): the prefix class must cross them or a real caller check reads as none.
const CALLER_CHECK =
  /\b(app_actor|app_ctx_user|app_ctx_get|app_ctx_rset|app_is_seeding|app_has_session|app_is_full_access|app_user_delegations|app_actor_region_filter|app_actor_is_admin|app_actor_is_system_admin|app_user_is_system_admin|app_can|app_has_permission|app_region_(?:check|read|write)|app_regions_check|calc_require_admin|definer_door_guard|[a-z][a-z0-9_]*_require(?:_[a-z0-9_]+)?|[a-z][a-z0-9_]*_can_[a-z0-9_]+|[a-z][a-z0-9_]*_is_participant|[a-z][a-z0-9_]*_actor|[a-z][a-z0-9_]*_need_[a-z0-9_]+|[a-z][a-z0-9_]*_assert_[a-z0-9_]+|[a-z][a-z0-9_]*_check_[a-z0-9_]+)\s*\(/i;
const WRITES = /\b(INSERT\s+INTO|UPDATE\s+[\w.]+\s+(?:\w+\s+)?SET|DELETE\s+FROM)\b/i;
const tables = new Set();
const fns = new Map(); // name -> { definer, writes, checked, searchPath, migration }
const doorPatched = new Set(); // names a door-patch migration has put a caller check on, until a later redefinition
const dirs = readdirSync(migDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.endsWith('_squash_rollback'))
  .map((d) => d.name)
  .sort();
for (const dir of dirs) {
  let raw;
  try {
    raw = readFileSync(join(migDir, dir, 'migration.sql'), 'utf8');
  } catch {
    continue;
  }
  const sql = strip(raw);
  for (const t of sql.matchAll(/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?/gi)) tables.add(t[1].toLowerCase());
  for (const t of sql.matchAll(/DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:public\.)?"?(\w+)"?/gi)) tables.delete(t[1].toLowerCase());
  for (const t of sql.matchAll(/ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?(?:public\.)?"?(\w+)"?\s+RENAME\s+TO\s+"?(\w+)"?/gi)) {
    tables.delete(t[1].toLowerCase());
    tables.add(t[2].toLowerCase());
  }
  // A rename done by a DO block (EXECUTE format('ALTER TABLE ... RENAME TO %I', pg_temp.map(name))) names no table in plain text.
  // Read the block's own pattern constant and its map function, and apply the plain (non-code, non-Arabic) rules to the known tables.
  for (const [from, to] of dynamicTableRenames(raw, [...tables])) {
    tables.delete(from);
    tables.add(to);
  }
  const head = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
  let m;
  while ((m = head.exec(raw))) {
    const as = /\bAS\s+(\$[a-z_]*\$)/gi;
    as.lastIndex = m.index;
    const a = as.exec(raw);
    if (!a) continue;
    const bodyStart = a.index + a[0].length;
    const bodyEnd = raw.indexOf(a[1], bodyStart);
    if (bodyEnd < 0) continue;
    const tailEnd = raw.indexOf(';', bodyEnd + a[1].length);
    const header = strip(raw.slice(m.index, a.index));
    const tail = strip(raw.slice(bodyEnd + a[1].length, tailEnd < 0 ? undefined : tailEnd));
    const bodyRaw = raw.slice(bodyStart, bodyEnd);
    const body = strip(bodyRaw);
    doorPatched.delete(m[1].toLowerCase()); // a redefinition after a door patch must carry its own check
    fns.set(m[1].toLowerCase(), {
      // trigger functions run on the writer's statement, not by a direct call
      definer: /SECURITY\s+DEFINER/i.test(header + tail) && !/RETURNS\s+(?:event_)?trigger\b/i.test(header),
      writes: WRITES.test(body),
      checked: CALLER_CHECK.test(body) || /--\s*grant-gate:\s*\S/.test(bodyRaw),
      searchPath: /SET\s+search_path/i.test(header + tail),
      migration: dir,
    });
    head.lastIndex = bodyEnd;
  }
  for (const p of raw.matchAll(/^--\s*definer-door-patch:\s*([a-z0-9_,]+)\s*$/gim))
    for (const n of p[1].split(',')) doorPatched.add(n.toLowerCase());
}
for (const [name, f] of [...fns.entries()].sort()) {
  if (f.definer && f.writes && !f.checked && !doorPatched.has(name)) findings.push(`function:${name}`);
  if (f.definer && !f.searchPath) findings.push(`search_path:${name}`);
}

for (const t of topLevel) if (t && !/\s/.test(t) && !tables.has(t.toLowerCase())) findings.push(`revoke_missing_table:${t}`);

// Rule 5: a table REVOKE from pmis_app that does not also name sham_app. Run on app_grants.sql and every migration (comments stripped).
const sha = (x) => createHash('sha1').update(x).digest('hex').slice(0, 8);
function singleRoleRevokes(file, raw) {
  const out = [];
  const re = /REVOKE\s+([A-Z][A-Z, ]*?)\s+ON\s+(?!(?:ALL\s+)?(?:FUNCTIONS?|PROCEDURES?|ROUTINES?|SCHEMAS?|SEQUENCES?|TABLES|DATABASE|DOMAIN|TYPE|LANGUAGE)\b)(?:TABLE\s+)?([^;]*?)\s+FROM\s+([^;]*)/gi;
  for (const m of strip(raw).matchAll(re)) {
    const roles = m[3].split(/[\s,'";()]+/).map((r) => r.toLowerCase());
    if (!roles.includes('pmis_app') || roles.includes('sham_app')) continue;
    out.push(`revoke_single_role:${file}:${sha(`${m[1]} ${m[2]} ${m[3]}`.replace(/\s+/g, ' ').trim().toLowerCase())}`);
  }
  return out;
}
findings.push(...singleRoleRevokes('app_grants.sql', read('db/sql/app_grants.sql')));
for (const dir of dirs) {
  try {
    findings.push(...singleRoleRevokes(dir, readFileSync(join(migDir, dir, 'migration.sql'), 'utf8')));
  } catch {
    /* no migration.sql */
  }
}

const fresh = findings.filter((f) => !baseline.has(f));
const stale = [...baseline].filter((b) => !findings.includes(b));
if (stale.length) console.log(`db grants: ${stale.length} baseline line(s) are fixed now; remove them: ${stale.join(', ')}`);
const strict = process.argv.includes('--strict');
const blocking = fresh.filter((f) => strict || !f.startsWith('function:'));
for (const f of fresh.filter((x) => !blocking.includes(x)))
  console.log(`::warning title=db grants::${f} (migration ${fns.get(f.slice(9)).migration}): SECURITY DEFINER, writes data, no caller check in its body. Check app_actor() or a right/region helper, or mark a reviewed internal function with "-- grant-gate: <reason>".`);
if (blocking.length) {
  console.error(`db grants: ${blocking.length} new finding(s):`);
  for (const f of blocking) {
    if (f.startsWith('table:'))
      console.error(`  - ${f}: no RLS and still writable by pmis_app. Enable RLS, or add "REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ${f.slice(6)} FROM sham_app, pmis_app;" to db/sql/app_grants.sql.`);
    else if (f.startsWith('revoke_missing_table:'))
      console.error(`  - ${f}: app_grants.sql revokes on a table that no longer exists (renamed or dropped). The script stops there after granting every table. Rename the REVOKE in the same change.`);
    else if (f.startsWith('revoke_single_role:'))
      console.error(`  - ${f}: a table REVOKE from pmis_app that does not name sham_app. app_grants.sql grants sham_app directly, so the right stays. Write "FROM sham_app, pmis_app" (guard the sham_app part with a pg_roles check inside a migration DO block).`);
    else if (f.startsWith('search_path:'))
      console.error(`  - ${f}: SECURITY DEFINER without SET search_path. Add "SET search_path = pg_catalog, public".`);
    else
      console.error(`  - ${f} (migration ${fns.get(f.slice(9)).migration}): SECURITY DEFINER, writes data, no caller check. Check app_actor() or a right/region helper in the body, or mark a reviewed internal function with "-- grant-gate: <reason>".`);
  }
  process.exit(1);
}
console.log(`db grants: ${allow.size} allow-listed tables and ${fns.size} functions checked; ${findings.length - fresh.length} known finding(s) in the baseline, ${fresh.length - blocking.length} new warning(s), no new blocking finding.`);
