#!/usr/bin/env node
// DOM-04 CI rule: API code must never read/write a table directly when the
// table's only RLS policy is rls_seed_write (seed-only). Such tables are
// reachable only through SECURITY DEFINER doors; a direct read as sham_app
// silently returns nothing and a direct write is refused.
// Usage: node scripts/check-seed-only-direct-reads.mjs [repo-root]
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const root = process.argv[2] ?? '.';
const sqlDir = join(root, 'db/sql');
const apiDir = join(root, 'apps/api/src');

const policies = new Map(); // table -> Set(policy names)
for (const f of readdirSync(sqlDir).filter((x) => x.endsWith('.sql'))) {
  const text = readFileSync(join(sqlDir, f), 'utf8');
  for (const m of text.matchAll(/CREATE POLICY\s+(\w+)\s+ON\s+(?:public\.)?(\w+)/gi)) {
    if (!policies.has(m[2])) policies.set(m[2], new Set());
    policies.get(m[2]).add(m[1]);
  }
  for (const m of text.matchAll(/DROP POLICY IF EXISTS\s+(\w+)\s+ON\s+(?:public\.)?(\w+)/gi)) {
    policies.get(m[2])?.delete(m[1]);
  }
}
const seedOnly = [...policies.entries()]
  .filter(([, ps]) => ps.size === 1 && ps.has('rls_seed_write'))
  .map(([t]) => t);

function walk(dir) {
  return readdirSync(dir).flatMap((e) => {
    const p = join(dir, e);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}
// Pre-existing direct accesses outside DOM-04's four surfaces, recorded
// 2026-12-31 so the rule fails on any NEW one. Removing an entry is the
// fix for that surface; adding one needs the same review as a door.
const BASELINE = new Set([
  'apps/api/src/contractors/gateway-automation.service.ts:automation_event_outbox',
  'apps/api/src/finance-hub/finance-controls.service.ts:automation_event_outbox',
  'apps/api/src/jobs/automation-flows.service.ts:automation_flows',
  'apps/api/src/jobs/automation-flows.service.ts:automation_event_outbox',
  'apps/api/src/relations/entity-related.service.ts:automation_flows',
  'apps/api/src/relations/entity-related.service.ts:link_triggers',
  'apps/api/src/settings/architecture-ops.service.ts:worker_instances',
  'apps/api/src/sites/site-locks.service.ts:import_batches',
  'apps/api/src/sites/site-locks.service.ts:import_batch_rows',
  'apps/api/src/templates/import.service.ts:import_batches',
  'apps/api/src/templates/import.service.ts:import_batch_rows',
  'apps/api/src/trust/trust-conditional.service.ts:automation_event_outbox',
  'apps/api/src/workflow/task-detail.service.ts:import_batches',
]);
const failures = [];
for (const file of walk(apiDir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
  const text = readFileSync(file, 'utf8');
  for (const table of seedOnly) {
    const re = new RegExp(`\\b(?:FROM|INTO|UPDATE|JOIN)\\s+(?:public\\.)?${table}\\b`, 'i');
    if (re.test(text) && !BASELINE.has(`${file.replace(root + '/', '')}:${table}`))
      failures.push(`${file}: direct access to seed-only table ${table}`);
  }
}
if (failures.length) {
  console.error('DOM-04 seed-only direct access:\n' + failures.join('\n'));
  process.exit(1);
}
console.log(`seed-only direct-read check: ${seedOnly.length} tables, 0 direct accesses`);
