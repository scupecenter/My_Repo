#!/usr/bin/env node
// Derived-files registry gate (SKILLS-FIX-20261218-31): every file that many carriers
// touch because it is generated from something else is named here with its kind
// (derived, or a hand-written guarded source/list), its source, its generator and
// the CI gate that proves it has not drifted. The gate fails when a registered file
// or its source disappears, or when the workflow step that guards it is removed, so
// a derived file can never silently become hand-maintained truth again and a
// hand-written source is never claimed as generated. Regeneration itself stays with
// each generator; this gate only proves the wiring exists.
// Run: node pmis/tools/quality/check-derived-files.mjs
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const registry = [
  { kind: 'derived', file: 'pmis/apps/web/src/api/schema.d.ts', source: 'pmis/contracts/openapi.yaml',
    generator: 'npm run gen:api (openapi-typescript) in pmis/apps/web',
    gate: '.github/workflows/quality-tools.yml', gateText: 'gen:api' },
  // workspace.dsl is the source model, not derived from the inventory: the
  // recorded inventory is the derived side, measured from the repo tree and
  // checked against the model by the C4 drift gate.
  { kind: 'derived', file: 'pmis/tools/quality/structurizr/inventory.json', source: 'pmis',
    generator: 'repo tree measured by structurizr/check-drift.mjs --write, checked against workspace.dsl',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Commit regenerated C4 exports on main; fail on drift elsewhere' },
  { kind: 'guarded-source', file: 'pmis/contracts/openapi.yaml', source: 'pmis/apps/api/src',
    generator: 'hand-maintained contract, one operation per served route',
    gate: '.github/workflows/ci.yml', gateText: 'check-openapi-routes.mjs' },
  { kind: 'guarded-list', file: 'pmis/apps/web/src/mocks/realApi.ts', source: 'pmis/contracts/openapi.yaml',
    generator: 'hand-maintained hybrid passthrough allowlist; every entry must be a contract operation, no duplicates',
    gate: '.github/workflows/quality-tools.yml', gateText: 'check-realapi-contract.mjs' },
  { kind: 'guarded-source', file: 'pmis/docs/architecture/c4/workspace.dsl', source: 'pmis/tools/quality/structurizr/inventory.json',
    generator: 'hand-written C4 model; the recorded inventory is measured from the tree and checked against it',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Validate and export the C4 model' },
  { kind: 'derived', file: 'pmis/docs/architecture/c4/diagrams/workspace.json', source: 'pmis/docs/architecture/c4/workspace.dsl',
    generator: 'Structurizr export in the quality-tools C4 job',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Commit regenerated C4 exports on main; fail on drift elsewhere' },
  { kind: 'derived', file: 'pmis/tools/quality/ratchet-baseline.json', source: 'pmis/tools/quality/check-ratchet.mjs',
    generator: 'measured Knip/jscpd/Spectral counts on main, shrink-only',
    gate: '.github/workflows/quality-tools.yml', gateText: 'node check-ratchet.mjs' },
  { kind: 'derived', file: 'pmis/tools/quality/api-folders.json', source: 'pmis/apps/api/src',
    generator: 'architecture docs gate inventory',
    gate: '.github/workflows/quality-tools.yml', gateText: 'check-architecture-docs.mjs' },
  { kind: 'derived', file: 'pmis/docs/architecture/merged-system.md', source: 'pmis/docs/architecture/c4/diagrams/workspace.json',
    generator: 'pmis/tools/quality/architecture/generate-diagrams.mjs',
    gate: '.github/workflows/architecture-diagrams.yml', gateText: 'generate-diagrams.mjs --check' },
  { kind: 'derived', file: 'pmis/docs/architecture/full-system.md', source: 'pmis/docs/architecture/full-system.components.json',
    generator: 'pmis/tools/quality/architecture/generate-diagrams.mjs (tags checked against live carrier states)',
    gate: '.github/workflows/architecture-diagrams.yml', gateText: 'generate-diagrams.mjs --check-tags' },
  { kind: 'guarded-source', file: 'pmis/docs/reference/relations-map.md', source: 'pmis/apps/api/prisma/migrations',
    generator: 'hand-written map; foreign-key appendix generated from the current migrations by generate-diagrams.mjs',
    gate: '.github/workflows/architecture-diagrams.yml', gateText: 'generate-diagrams.mjs --check' },
  { kind: 'derived', file: 'pmis/design/tokens.css', source: 'pmis/apps/web/src/styles/tokens.css',
    generator: 'npm run sync:tokens in pmis/apps/web (verbatim copy of the single token source)',
    gate: 'pmis/apps/web/src/styles/contrast.test.ts', gateText: 'verbatim copy of the single token source' },
  { kind: 'guarded-source', file: 'ARCHITECTURE.md', source: 'pmis/tools/quality/api-folders.json',
    generator: 'hand-written map; section 4 module table and section 8 snapshot recount are gate-checked, never hand-claimed',
    gate: '.github/workflows/quality-tools.yml', gateText: 'check-architecture-docs.mjs' },
  { kind: 'derived', file: 'pmis/db/sql', source: 'pmis/apps/api/prisma/migrations',
    generator: 'bash pmis/tools/checks/sync-mirrors.sh (byte-identical mirror per migration, same number and name)',
    gate: '.github/workflows/ci.yml', gateText: 'check-mirrors.sh' },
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
