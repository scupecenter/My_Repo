#!/usr/bin/env node
// Derived-files registry gate (SKILLS-FIX-20261218-31): every file that many carriers
// touch because it is generated from something else is named here with its kind
// (derived, or a hand-written guarded source/list), its source, its generator and
// the CI gate that proves it has not drifted. The gate fails when a registered file
// or its source disappears, or when the workflow step that guards it is removed, so
// a derived file can never silently become hand-maintained truth again and a
// hand-written source is never claimed as generated. Regeneration itself stays with
// each generator; this gate only proves the wiring exists.
// Run: node sham/tools/quality/check-derived-files.mjs
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const registry = [
  { kind: 'derived', file: 'sham/apps/web/src/api/schema.d.ts', source: 'sham/contracts/openapi.yaml',
    generator: 'npm run gen:api (openapi-typescript) in sham/apps/web',
    gate: '.github/workflows/quality-tools.yml', gateText: 'gen:api' },
  // workspace.dsl is the source model, not derived from the inventory: the
  // recorded inventory is the derived side, measured from the repo tree and
  // checked against the model by the C4 drift gate.
  { kind: 'derived', file: 'sham/tools/quality/structurizr/inventory.json', source: 'sham',
    generator: 'repo tree measured by structurizr/check-drift.mjs --write, checked against workspace.dsl',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Drift check against the recorded inventory' },
  { kind: 'guarded-source', file: 'sham/contracts/openapi.yaml', source: 'sham/apps/api/src',
    generator: 'hand-maintained contract, one operation per served route',
    gate: '.github/workflows/ci.yml', gateText: 'check-openapi-routes.mjs' },
  { kind: 'guarded-list', file: 'sham/apps/web/src/mocks/realApi.ts', source: 'sham/contracts/openapi.yaml',
    generator: 'hand-maintained hybrid passthrough allowlist; every entry must be a contract operation, no duplicates',
    gate: '.github/workflows/quality-tools.yml', gateText: 'check-realapi-contract.mjs' },
  { kind: 'guarded-source', file: 'sham/docs/architecture/c4/workspace.dsl', source: 'sham/tools/quality/structurizr/inventory.json',
    generator: 'hand-written C4 model; the recorded inventory is measured from the tree and checked against it',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Validate and export the C4 model' },
  { kind: 'derived', file: 'sham/docs/architecture/c4/diagrams/workspace.json', source: 'sham/docs/architecture/c4/workspace.dsl',
    generator: 'Structurizr export in the quality-tools C4 job',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Committed diagram exports in docs match the model' },
  { kind: 'derived', file: 'sham/tools/quality/ratchet-baseline.json', source: 'sham/tools/quality/check-ratchet.mjs',
    generator: 'measured Knip/jscpd/Spectral counts on main, shrink-only',
    gate: '.github/workflows/quality-tools.yml', gateText: 'node check-ratchet.mjs' },
  { kind: 'derived', file: 'sham/tools/quality/api-folders.json', source: 'sham/apps/api/src',
    generator: 'architecture docs gate inventory',
    gate: '.github/workflows/quality-tools.yml', gateText: 'check-architecture-docs.mjs' },
];
const problems = [];
for (const e of registry) {
  if (!existsSync(join(root, e.file))) problems.push(`registered file missing: ${e.file} (${e.kind}, source ${e.source}, generator ${e.generator})`);
  if (!existsSync(join(root, e.source))) problems.push(`source missing for ${e.file}: ${e.source}`);
  let wf = '';
  try { wf = readFileSync(join(root, e.gate), 'utf8'); } catch { problems.push(`gate workflow missing: ${e.gate}`); }
  if (wf && !wf.includes(e.gateText)) problems.push(`drift gate step removed for ${e.file}: "${e.gateText}" not in ${e.gate}`);
}
if (problems.length) {
  console.error(`Derived files: ${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Derived files: ${registry.length} registered, every source present and every drift gate wired.`);
