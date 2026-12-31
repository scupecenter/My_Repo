#!/usr/bin/env node
// LINK-09 CI gate: every literal passed to an emit function in TypeScript
// exists in the one event registry; dynamic SQL prefixes (handover_batch_
// || status, qr_ || p_event, what_if. || event) have registry expansions;
// the migration discovery scan that registers SQL literals is present with
// the same pattern, so offered names and emitted names cannot drift.
// Run: node tools/checks/check-event-registry.mjs
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const failures = [];
const registrySrc = readFileSync(join(root, 'apps/api/src/jobs/event-coverage-registry.ts'), 'utf8');
const pairs = new Set();
for (const m of registrySrc.matchAll(/\{ source: '([^']+)', event: '([^']+)'/g)) pairs.add(`${m[1]}/${m[2]}`);
for (const m of registrySrc.matchAll(/\{ source: "([^"]+)", event: "([^"]+)"/g)) pairs.add(`${m[1]}/${m[2]}`);
if (pairs.size < 50) failures.push(`event registry too small: ${pairs.size} pairs`);
for (const required of ['register/created', 'register/field_changed', 'register/rejected',
  'scheduler/loop_failed', 'methodology/ceremony_linked', 'governance/governance.policy_updated']) {
  if (!pairs.has(required)) failures.push(`registry missing ${required}`);
}
function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, name.name);
    if (name.isDirectory()) { if (name.name !== 'node_modules' && name.name !== 'generated') walk(p, out); }
    else if (name.name.endsWith('.ts') && !name.name.endsWith('.test.ts')) out.push(p);
  }
  return out;
}
for (const file of walk(join(root, 'apps/api/src'))) {
  const src = readFileSync(file, 'utf8');
  for (const m of src.matchAll(/automation_emit_event\(\s*'([a-z][a-z0-9_]*)'\s*,\s*'([a-z][a-z0-9_.]*)'/g)) {
    if (!pairs.has(`${m[1]}/${m[2]}`)) {
      failures.push(`${relative(root, file)}: emit literal ${m[1]}/${m[2]} not in event registry`);
    }
  }
}
// Dynamic prefixes in SQL must have at least one registry expansion.
for (const [source, prefix] of [['methodology', 'handover_batch_'], ['methodology', 'methodology.release_'],
  ['qr_labels', 'qr_'], ['what_if', 'what_if.']]) {
  if (![...pairs].some((p) => p.startsWith(`${source}/${prefix}`))) {
    failures.push(`dynamic emit prefix ${source}/${prefix} has no registry expansion`);
  }
}
// The migration discovery scan registers SQL literals at migrate time.
const migDir = join(root, 'apps/api/prisma/migrations');
const mig = readdirSync(migDir).find((d) => d.includes('link09_event_registry'));
if (!mig) failures.push('link09 event registry migration missing');
else {
  const sql = readFileSync(join(migDir, mig, 'migration.sql'), 'utf8');
  if (!sql.includes('automation_event_registry_refresh')) failures.push('registry discovery refresh missing');
  if (!sql.includes('automation_event_unknown_log')) failures.push('unknown-pair log missing');
}
if (failures.length) { console.error(failures.join('\n')); process.exit(1); }
console.log(`event registry ok: ${pairs.size} pairs`);
