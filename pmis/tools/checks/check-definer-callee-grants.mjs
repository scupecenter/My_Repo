#!/usr/bin/env node
// Definer callee-grant and audit gates (security review, 9507 follow-ups, 2026-12-09). Revoking PUBLIC EXECUTE
// from helper functions (9498) makes EXECUTE checks inside a SECURITY DEFINER body run as the function's OWNER.
// Rules:
//  1. (live) Callee-grant walk: for every SECURITY DEFINER function f in public, owner(f) must hold EXECUTE
//     (has_function_privilege) on every callee reachable by name from f's body, walking through SECURITY INVOKER
//     callees (their bodies also run as the caller's owner) and switching owner at each DEFINER hop. Callee name
//     resolution is name-based: an overload set the owner can partly reach counts as reachable, and constructed
//     names (format('%I', var)) are invisible - both documented blind spots (p4a_hook is the one reviewed
//     constructor; its names are allow-listed in the body). Fails with function, callee, owner.
//  2. (live list, static scan) Migrator DO-block rule: a migration DO block runs as the migrator role, so it must
//     not reference a function that role cannot execute. The can't-execute list is derived from the live catalog
//     for MIGRATOR_ROLE (default: current_user of the DATABASE_URL connection; in CI that is the superuser that
//     just ran the migrations, so the list is empty and the rule is a no-op guard; set MIGRATOR_ROLE=sham_migrator
//     to audit the hardened deployment - a legacy set there is expected; it is tracked in the master list as
//     SEC-DO-BLOCK-LEGACY-11-BASELINE, not in this script). A finding is waived by a "-- migrator-ok: <reason>"
//     marker comment on the referencing line.
//  3. (static) Fixed audit names: a function owned by sham_definer whose body calls idm_audit must pass a string
//     literal event name (idm_audit\(\s*'[a-z0-9_.]+'); a computed name fails with file:line. Ownership follows
//     ALTER FUNCTION ... OWNER TO, including the FOREACH-array dynamic form.
//  4. (live) audit_log write watch: the set of roles holding INSERT/UPDATE/DELETE on public.audit_log is pinned
//     in tools/checks/audit-log-writers-baseline.txt. A new writer fails; a removed writer is reported so the
//     baseline can be updated. Watch-only over the current state: nothing here requires a revoke.
// Rules 1, 2 and 4 need a database (DATABASE_URL, or PGHOST+PGDATABASE). Without one they report as skipped and
// only rule 3 runs. Run: node tools/checks/check-definer-callee-grants.mjs
//      DATABASE_URL=postgres://... node tools/checks/check-definer-callee-grants.mjs
//  5. (live) Invoker-trigger walk: a SECURITY INVOKER trigger function runs as the role that fires the trigger (the
//     DML role; the reset role for TRUNCATE). For every non-internal trigger on a public table whose function is
//     INVOKER, each non-superuser role holding the table privilege for the trigger event (INSERT/UPDATE/DELETE/
//     TRUNCATE) must hold EXECUTE on every callee reachable by name (INVOKER callees walked as that same role; a
//     DEFINER callee ends the walk, rule 1 covers it). Fails with table.trigger, function, firing role, callee.
//     Logic lives in tools/checks/invoker-trigger-walk.mjs (self-tested without a database).
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { invokerTriggerGaps } from './invoker-trigger-walk.mjs';

const root = process.env.EXEC_CHECK_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..'); // EXEC_CHECK_ROOT: the self-test points it at a fixture tree
const migDir = join(root, 'apps/api/prisma/migrations');
const strip = (s) => s.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
const read = (p) => readFileSync(join(root, p), 'utf8');
const list = (p) => {
  try {
    return new Set(read(p).split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean));
  } catch {
    return new Set();
  }
};
const auditLogBaseline = list('tools/checks/audit-log-writers-baseline.txt');

// ---- Static pass: functions (with body ranges), ownership, DO blocks, in migration order. ----
const dirs = readdirSync(migDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.endsWith('_squash_rollback'))
  .map((d) => d.name)
  .sort();
const files = [];
for (const dir of dirs) {
  try {
    files.push([dir, readFileSync(join(migDir, dir, 'migration.sql'), 'utf8')]);
  } catch {
    /* no migration.sql in this dir */
  }
}
const fns = new Map(); // name -> { definer, dir, bodyRaw, bodyStart }
const owner = new Map(); // name -> latest role
const doBlocks = []; // { dir, raw, body, index } body = cleaned for call extraction, raw = original match
const lineOf = (raw, idx) => raw.slice(0, idx).split('\n').length;
for (const [dir, raw] of files) {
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
    const headerTail = strip(raw.slice(m.index, a.index) + ' ' + (tailEnd < 0 ? '' : raw.slice(bodyEnd, tailEnd)));
    fns.set(m[1].toLowerCase(), {
      definer: /SECURITY\s+DEFINER/i.test(headerTail) && !/RETURNS\s+(?:event_)?trigger\b/i.test(headerTail),
      dir,
      bodyRaw: raw.slice(bodyStart, bodyEnd),
      bodyStart,
    });
    head.lastIndex = bodyEnd;
  }
  for (const o of raw.matchAll(/ALTER\s+FUNCTION\s+(?:public\.)?"?([a-z_][a-z0-9_]*)"?\s*\([\s\S]*?\)\s+OWNER\s+TO\s+(\w+)/gi))
    owner.set(o[1].toLowerCase(), o[2].toLowerCase());
  for (const b of raw.matchAll(/(?:^|;)\s*DO\s+(\$[a-z_]*\$)([\s\S]*?)\1/gm)) {
    // FOREACH f IN ARRAY ARRAY['name(sig)', ...] LOOP EXECUTE format('ALTER FUNCTION %s OWNER TO role', f)
    const dynOwner = /ALTER\s+FUNCTION\s+%s\s+OWNER\s+TO\s+(\w+)/i.exec(b[2]);
    if (dynOwner)
      for (const s of b[2].matchAll(/'([a-z_][a-z0-9_]*)\s*\([^']*?\)'/gi)) owner.set(s[1].toLowerCase(), dynOwner[1].toLowerCase());
    doBlocks.push({ dir, raw, body: b[2], index: b.index + b[0].indexOf(b[2]) });
  }
}
// Mask a match in place with equal-length spaces so offsets stay valid for line numbers and marker checks.
const mask = (text, re) => text.replace(re, (m) => ' '.repeat(m.length));
// Call sites in a raw DO-block body: schema-qualified names inside string literals are dynamic SQL
// (EXECUTE format('... public.f() ...')); bare names count only outside string literals and outside DDL
// statements that name functions without calling them (conditional grants, owner changes, existence checks).
// Tagged dollar strings inside the block ($sql$...$sql$ holding a dynamic CREATE FUNCTION) are data too.
function callSites(rawBody, baseOffset) {
  const sites = []; // { name, offset }
  const body = mask(rawBody, /--[^\n]*/g); // comments mention functions without calling them
  for (const lit of body.matchAll(/'((?:[^']|'')*)'/g)) {
    const inner = mask(lit[1], /\b(GRANT|REVOKE|ALTER\s+FUNCTION)\s[^;]*/gi);
    for (const c of inner.matchAll(/public\.([a-z_][a-z0-9_]*)\s*\(/gi))
      sites.push({ name: c[1].toLowerCase(), offset: baseOffset + lit.index + 1 + c.index });
  }
  let outside = mask(body, /(\$[a-z_]+\$)[\s\S]*?\1/g);
  outside = mask(outside, /'(?:[^']|'')*'/g);
  outside = mask(outside, /\b(GRANT|REVOKE)\s[^;]*;/gi);
  outside = mask(outside, /\bALTER\s+FUNCTION\s[^;]*;/gi);
  outside = mask(outside, /\bto_reg(?:procedure|class)\s*\(\s*'[^']*'\s*\)/gi);
  for (const c of outside.matchAll(/(?:public\.)?([a-z_][a-z0-9_]*)\s*\(/gi)) sites.push({ name: c[1].toLowerCase(), offset: baseOffset + c.index });
  return sites;
}

const findings = [];

// ---- Rule 3 (static): fixed audit event names for sham_definer-owned functions. ----
for (const [name, f] of fns) {
  if ((owner.get(name) || '') !== 'sham_definer') continue;
  for (const c of f.bodyRaw.matchAll(/\bidm_audit\s*\(/g)) {
    const after = f.bodyRaw.slice(c.index);
    if (!/^idm_audit\s*\(\s*'[a-z0-9_.]+'/.test(after))
      findings.push(`audit_name:${f.dir}:${lineOf(files.find(([d]) => d === f.dir)[1], f.bodyStart + c.index)}:${name}`);
  }
}
if (findings.length) {
  console.error(`definer callee grants: ${findings.length} new finding(s):`);
  for (const f of findings) {
    const [, dir, line, name] = f.split(':');
    console.error(`  - ${dir}/migration.sql:${line}: sham_definer-owned ${name} calls idm_audit with a computed event name. Pass a fixed string literal (idm_audit('some_event', ...)) so audit events stay a closed, greppable set.`);
  }
  process.exit(1);
}
console.log(`definer callee grants (static): ${fns.size} functions and ${doBlocks.length} DO blocks scanned; every sham_definer-owned idm_audit call passes a literal event name.`);

// ---- Live rules need a database. ----
const live = process.env.DATABASE_URL || (process.env.PGHOST && process.env.PGDATABASE);
if (!live) {
  console.log('definer callee grants (live): skipped (set DATABASE_URL or PGHOST+PGDATABASE for the callee-grant walk, the migrator DO-block list and the audit_log watch).');
  process.exit(0);
}
const psqlArgs = (sql) => [...(process.env.DATABASE_URL ? [process.env.DATABASE_URL] : []), '-X', '-q', '-At', '-c', sql];
function query(sql) {
  const r = spawnSync('psql', psqlArgs(sql), { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) {
    console.error(`definer callee grants (live): psql failed: ${(r.stderr || r.error?.message || '').trim()}`);
    process.exit(2);
  }
  return JSON.parse(r.stdout || '[]');
}
const catalog = query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (
  SELECT p.oid::text AS oid, p.proname AS name, r.rolname AS owner, p.prosecdef AS definer, p.prosrc AS src
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace JOIN pg_roles r ON r.oid = p.proowner
  WHERE n.nspname = 'public' AND p.prokind = 'f') t;`);

// Rule 1: callee-grant walk.
const owners = [...new Set(catalog.filter((x) => x.definer).map((x) => x.owner))];
const priv = query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (
  SELECT ro.rolname AS role, p.oid::text AS oid, has_function_privilege(ro.oid, p.oid, 'EXECUTE') AS can
  FROM pg_roles ro CROSS JOIN pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND ro.rolname = ANY (ARRAY[${owners.map((o) => `'${o.replace(/'/g, "''")}'`).join(',')}]::text[])) t;`);
const can = new Map();
for (const row of priv) {
  if (!row.can) continue;
  if (!can.has(row.role)) can.set(row.role, new Set());
  can.get(row.role).add(row.oid);
}
const byName = new Map();
for (const f of catalog) {
  if (!byName.has(f.name)) byName.set(f.name, []);
  byName.get(f.name).push(f);
}
const calleesOf = (src) => [...new Set([...src.matchAll(/public\.([a-z_][a-z0-9_]*)\s*\(/gi)].map((m) => m[1].toLowerCase()))];
const gaps = [];
for (const f of catalog.filter((x) => x.definer)) {
  const ok = can.get(f.owner) || new Set();
  const seen = new Set([f.oid]);
  const queue = calleesOf(f.src);
  while (queue.length) {
    const name = queue.shift();
    const overloads = (byName.get(name) || []).filter((o) => !seen.has(o.oid));
    if (!overloads.length) continue;
    for (const o of overloads) seen.add(o.oid);
    const reachable = overloads.filter((o) => ok.has(o.oid));
    if (!reachable.length) {
      gaps.push(`${f.name} (owner ${f.owner}) -> ${name}`);
      continue;
    }
    for (const o of reachable.filter((x) => !x.definer)) queue.push(...calleesOf(o.src)); // INVOKER bodies run as the caller's owner
  }
}
if (gaps.length) {
  console.error(`definer callee grants (live): ${gaps.length} owner/callee EXECUTE gap(s):`);
  for (const g of gaps) console.error(`  - ${g}`);
  process.exit(1);
}
console.log(`definer callee grants (live): ${catalog.filter((x) => x.definer).length} SECURITY DEFINER functions walked; every owner reaches every callee.`);

// Rule 5: invoker-trigger walk (see invoker-trigger-walk.mjs).
const trig = query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (
  SELECT c.relname AS "table", g.tgname AS trigger, g.tgfoid::text AS "fnOid",
    coalesce((SELECT json_agg(ro.rolname ORDER BY ro.rolname) FROM pg_roles ro
      WHERE NOT ro.rolsuper AND ro.rolname NOT LIKE 'pg\\_%'
        AND ((g.tgtype & 4 <> 0 AND has_table_privilege(ro.oid, c.oid, 'INSERT'))
          OR (g.tgtype & 8 <> 0 AND has_table_privilege(ro.oid, c.oid, 'DELETE'))
          OR (g.tgtype & 16 <> 0 AND has_table_privilege(ro.oid, c.oid, 'UPDATE'))
          OR (g.tgtype & 32 <> 0 AND has_table_privilege(ro.oid, c.oid, 'TRUNCATE')))), '[]'::json) AS roles
  FROM pg_trigger g JOIN pg_class c ON c.oid = g.tgrelid JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE NOT g.tgisinternal AND n.nspname = 'public') t;`);
const firing = [...new Set(trig.flatMap((t) => t.roles))];
const firePriv = firing.length
  ? query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (
  SELECT ro.rolname AS role, p.oid::text AS oid
  FROM pg_roles ro CROSS JOIN pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.prokind = 'f' AND has_function_privilege(ro.oid, p.oid, 'EXECUTE')
    AND ro.rolname = ANY (ARRAY[${firing.map((o) => `'${o.replace(/'/g, "''")}'`).join(',')}]::text[])) t;`)
  : [];
const fireCan = new Map();
for (const row of firePriv) {
  if (!fireCan.has(row.role)) fireCan.set(row.role, new Set());
  fireCan.get(row.role).add(row.oid);
}
const trigGaps = invokerTriggerGaps(catalog, trig, fireCan);
if (trigGaps.length) {
  console.error(`definer callee grants (invoker triggers): ${trigGaps.length} firing-role/callee EXECUTE gap(s):`);
  for (const g of trigGaps) console.error(`  - ${g}: the trigger function is SECURITY INVOKER, so the firing role needs EXECUTE on the callee. Grant it to that role, or make the callee reachable through a DEFINER door.`);
  process.exit(1);
}
console.log(`definer callee grants (invoker triggers): ${trig.length} triggers checked; every firing role reaches every callee of an INVOKER trigger function.`);

// Rule 2: migrator DO-block rule.
const migrator = (process.env.MIGRATOR_ROLE || query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (SELECT current_user AS u) t;`)[0].u);
const migPriv = query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (
  SELECT p.proname AS name, has_function_privilege(${'\u0027'}${migrator.replace(/'/g, "''")}${'\u0027'}, p.oid, 'EXECUTE') AS can
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = 'public' AND p.prokind = 'f') t;`);
const cantExec = new Set(migPriv.filter((r) => !r.can).map((r) => r.name));
const migFindings = new Set();
for (const b of doBlocks) {
  for (const site of callSites(b.body, b.index)) {
    if (!cantExec.has(site.name)) continue;
    const line = lineOf(b.raw, site.offset);
    const lineText = b.raw.split('\n')[line - 1] || '';
    if (/--\s*migrator-ok\s*:/.test(lineText)) continue;
    migFindings.add(`migrator_do:${b.dir}:${line}:${site.name}`);
  }
}
const migFresh = [...migFindings];
if (migFresh.length) {
  console.error(`definer callee grants (migrator): ${migFresh.length} new finding(s) for role ${migrator}:`);
  for (const f of migFresh) {
    const [, dir, line, name] = f.split(':');
    console.error(`  - ${dir}/migration.sql:${line}: DO block references ${name}, which the migrator role cannot execute; a fresh install under a non-superuser migrator fails there. Grant EXECUTE to the migrator role, move the call out of the DO block, or mark a reviewed line with "-- migrator-ok: <reason>".`);
  }
  process.exit(1);
}
console.log(`definer callee grants (migrator): ${doBlocks.length} DO blocks checked against ${cantExec.size} functions ${migrator} cannot execute; no unmarked reference.`);

// Rule 4: audit_log write watch.
const writers = query(`SELECT coalesce(json_agg(row_to_json(t)), '[]') FROM (
  SELECT g.rolname AS role, a.privilege_type AS priv
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace, aclexplode(c.relacl) a JOIN pg_roles g ON g.oid = a.grantee
  WHERE n.nspname = 'public' AND c.relname = 'audit_log' AND a.privilege_type IN ('INSERT','UPDATE','DELETE','TRUNCATE')) t;`);
const current = new Set(writers.map((w) => `${w.role}:${w.priv}`));
const newWriters = [...current].filter((w) => !auditLogBaseline.has(w));
const goneWriters = [...auditLogBaseline].filter((w) => !current.has(w));
if (goneWriters.length) console.log(`definer callee grants (audit_log): ${goneWriters.length} write grant(s) are gone now; remove them from tools/checks/audit-log-writers-baseline.txt: ${goneWriters.join(', ')}`);
if (newWriters.length) {
  console.error(`definer callee grants (audit_log): ${newWriters.length} NEW write grant(s) on public.audit_log:`);
  for (const w of newWriters) console.error(`  - ${w}: audit rows should go through the log_audit_write / idm_audit doors. If this grant is deliberate, add "${w}" to tools/checks/audit-log-writers-baseline.txt with a reason comment.`);
  process.exit(1);
}
console.log(`definer callee grants (audit_log): ${current.size} write grant(s) on public.audit_log, all pinned in the baseline.`);
