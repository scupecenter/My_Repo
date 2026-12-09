#!/usr/bin/env node
// GRANT-TEMPLATE inventory (security hardening, least privilege): lists the SECURITY DEFINER functions that the migrations create and whose EXECUTE
// right is not closed to PUBLIC. PostgreSQL gives EXECUTE to PUBLIC on every new function, so a definer function without
// `REVOKE ALL ON FUNCTION ... FROM PUBLIC` can be called by any role that can connect. Also lists every `GRANT EXECUTE ... TO PUBLIC`.
// Limit: this is a static reading of the migration text. 0003 sets ALTER DEFAULT PRIVILEGES (REVOKE EXECUTE FROM PUBLIC) for functions created by pmis_definer and
// pmis_identity_owner; a listed function may therefore already be closed in a real database. The list is the set to confirm there, not a proof of exposure.
// Static, needs no database. It parses CREATE FUNCTION and REVOKE/GRANT in migration order, including the standard loop of docs/spec/grant-template.md
// (FOREACH f IN ARRAY ARRAY['name(args)', ...] ... REVOKE ALL ON FUNCTION %s FROM PUBLIC).
// Report mode by default: always exits 0 and prints the list. `--strict` exits 1 when anything is listed (for a later CI step, not wired here).
// Run: node tools/check-grants.mjs [--strict] [--json]
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const migDir = join(root, 'apps/api/prisma/migrations');
const strict = process.argv.includes('--strict');
const asJson = process.argv.includes('--json');

const strip = (sql) => sql.replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');
const ident = '(?:public\\.)?"?([a-zA-Z_][a-zA-Z0-9_]*)"?';
// the function name only: arguments differ between overloads and the checks are by name
const createRe = new RegExp(`CREATE\\s+(?:OR\\s+REPLACE\\s+)?FUNCTION\\s+${ident}\\s*\\(`, 'gi');
const revokeRe = new RegExp(`REVOKE\\s+(?:ALL|EXECUTE)(?:\\s+PRIVILEGES)?\\s+ON\\s+FUNCTION\\s+${ident}\\s*(?:\\(|FROM|,)[^;]*?FROM\\s+PUBLIC`, 'gi');
const grantPublicRe = new RegExp(`GRANT\\s+EXECUTE\\s+ON\\s+FUNCTION\\s+${ident}[^;]*?TO\\s+PUBLIC`, 'gi');
const arrayNameRe = /'([a-z_][a-z0-9_]*)\s*\(/g;

const dirs = readdirSync(migDir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.endsWith('_squash_rollback')).map((d) => d.name).sort();
const definers = new Map(); // name -> migration where last created
const closed = new Set();   // names with a REVOKE ... FROM PUBLIC seen after or in the creating migration
const publicGrants = [];
for (const dir of dirs) {
  let raw;
  try { raw = readFileSync(join(migDir, dir, 'migration.sql'), 'utf8'); } catch { continue; }
  const sql = strip(raw);
  let m;
  // a function body can hold more than one statement, so a definer is found by looking at the text between this CREATE and the next one
  const starts = [];
  createRe.lastIndex = 0;
  while ((m = createRe.exec(sql))) starts.push({ name: m[1], at: m.index });
  for (let i = 0; i < starts.length; i++) {
    const seg = sql.slice(starts[i].at, i + 1 < starts.length ? starts[i + 1].at : sql.length);
    const head = seg.slice(0, seg.search(/\$[a-z_]*\$/i) > 0 ? seg.search(/\$[a-z_]*\$/i) : 600);
    if (/SECURITY\s+DEFINER/i.test(head)) { definers.set(starts[i].name, dir); closed.delete(starts[i].name); }
  }
  revokeRe.lastIndex = 0;
  while ((m = revokeRe.exec(sql))) closed.add(m[1]);
  // the standard loop: names in an ARRAY['name(args)', ...] of a block that revokes with format('REVOKE ALL ON FUNCTION %s FROM PUBLIC')
  for (const blk of sql.split(/\bDO\s+\$/i).slice(1)) {
    if (!/REVOKE\s+ALL\s+ON\s+FUNCTION\s+%s\s+FROM\s+PUBLIC/i.test(blk)) continue;
    arrayNameRe.lastIndex = 0;
    while ((m = arrayNameRe.exec(blk))) closed.add(m[1]);
  }
  grantPublicRe.lastIndex = 0;
  while ((m = grantPublicRe.exec(sql))) publicGrants.push({ name: m[1], migration: dir });
}
const open = [...definers].filter(([n]) => !closed.has(n)).map(([name, migration]) => ({ name, migration })).sort((a, b) => a.migration.localeCompare(b.migration) || a.name.localeCompare(b.name));
if (asJson) console.log(JSON.stringify({ definer_functions: definers.size, open, public_grants: publicGrants }, null, 2));
else {
  console.log(`SECURITY DEFINER functions: ${definers.size}; without a REVOKE FROM PUBLIC seen: ${open.length}; GRANT EXECUTE TO PUBLIC: ${publicGrants.length}`);
  for (const o of open) console.log(`  open   ${o.name}  (${o.migration})`);
  for (const g of publicGrants) console.log(`  public ${g.name}  (${g.migration})`);
}
process.exit(strict && (open.length || publicGrants.length) ? 1 : 0);
