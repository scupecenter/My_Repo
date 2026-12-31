#!/usr/bin/env node
// FEAT-03 CI check (static half): the repaired kinds name real tables
// and om_ticket is guarded. The runtime half is LINK-15's smoke SQL,
// which asserts EVERY active kind has a table on fresh + upgraded DBs
// (baseline tables are not all CREATE TABLE in db/sql, so a static
// scan of history would false-positive).
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

export function auditRepairedKinds(sql) {
  const bad = [];
  if (!/kind = 'asset'/.test(sql) || !/source_table = 'asset_lifecycle'/.test(sql)) bad.push('asset must map to asset_lifecycle');
  if (!/kind = 'pm_plan'/.test(sql) || !/source_table = 'om_pm_plans'/.test(sql)) bad.push('pm_plan must map to om_pm_plans');
  if (!/is_active = to_regclass\('public\.om_tickets'\) IS NOT NULL/.test(sql)) bad.push('om_ticket must be inactive until om_tickets exists');
  if (!/to_regclass\('public\.' \|\| k\.source_table\) IS NULL/.test(sql)) bad.push('entity_ref/entity_ref_valid need the missing-table guard');
  return bad;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = process.argv[2] ?? join(fileURLToPath(new URL('.', import.meta.url)), '../..');
  const dir = join(root, 'db/sql');
  const file = readdirSync(dir).find((n) => n.includes('_feat03_'));
  if (!file || !existsSync(join(dir, file))) { console.error('FEAT-03 migration missing'); process.exit(1); }
  const bad = auditRepairedKinds(readFileSync(join(dir, file), 'utf8'));
  if (bad.length) { console.error(bad.join('\n')); process.exit(1); }
  console.log('check-entity-kinds: OK');
}
