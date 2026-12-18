#!/usr/bin/env node
// Derived-files registry gate (SKILLS-FIX-20261218-31): every file that many carriers
// touch because it is generated from something else is named here with its source,
// its generator and the CI gate that proves it has not drifted. The gate fails when
// a registered derived file or its source disappears, or when the workflow step that
// guards it is removed, so a derived file can never silently become hand-maintained
// truth again. Regeneration itself stays with each generator; this gate only proves
// the wiring exists. Run: node pmis/tools/quality/check-derived-files.mjs
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const registry = [
  { derived: 'pmis/apps/web/src/api/schema.d.ts', source: 'pmis/contracts/openapi.yaml',
    generator: 'npm run gen:api (openapi-typescript) in pmis/apps/web',
    gate: '.github/workflows/quality-tools.yml', gateText: 'gen:api' },
  // workspace.dsl is the source model, not derived from the inventory: the
  // recorded inventory is the derived side, measured from the repo tree and
  // checked against the model by the C4 drift gate.
  { derived: 'pmis/tools/quality/structurizr/inventory.json', source: 'pmis/docs/architecture/c4/workspace.dsl',
    generator: 'recorded inventory measured from the repo tree (check:c4)',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Drift check against the recorded inventory' },
  { derived: 'pmis/contracts/openapi.yaml', source: 'pmis/apps/api/src',
    generator: 'hand-maintained contract, one operation per served route',
    gate: '.github/workflows/ci.yml', gateText: 'check-openapi-routes.mjs' },
  { derived: 'pmis/apps/web/src/mocks/realApi.ts', source: 'pmis/apps/api/src',
    generator: 'hand-maintained hybrid passthrough list, one line per controller route',
    gate: '.github/workflows/ci.yml', gateText: 'Web (typecheck, lint, unit tests, build, Playwright e2e)' },
  { derived: 'pmis/docs/architecture/c4/diagrams/workspace.json', source: 'pmis/docs/architecture/c4/workspace.dsl',
    generator: 'Structurizr export in the quality-tools C4 job',
    gate: '.github/workflows/quality-tools.yml', gateText: 'Drift check against the recorded inventory' },
  { derived: 'pmis/tools/quality/ratchet-baseline.json', source: 'pmis/tools/quality/check-ratchet.mjs',
    generator: 'measured Knip/jscpd/Spectral counts on main, shrink-only',
    gate: '.github/workflows/quality-tools.yml', gateText: 'node check-ratchet.mjs' },
  { derived: 'pmis/tools/quality/api-folders.json', source: 'pmis/apps/api/src',
    generator: 'architecture docs gate inventory',
    gate: '.github/workflows/quality-tools.yml', gateText: 'check-architecture-docs.mjs' },
];
const problems = [];
for (const e of registry) {
  if (!existsSync(join(root, e.derived))) problems.push(`derived file missing: ${e.derived} (source ${e.source}, generator ${e.generator})`);
  if (!existsSync(join(root, e.source))) problems.push(`source missing for ${e.derived}: ${e.source}`);
  let wf = '';
  try { wf = readFileSync(join(root, e.gate), 'utf8'); } catch { problems.push(`gate workflow missing: ${e.gate}`); }
  if (wf && !wf.includes(e.gateText)) problems.push(`drift gate step removed for ${e.derived}: "${e.gateText}" not in ${e.gate}`);
}
if (problems.length) {
  console.error(`Derived files: ${problems.length} problem(s):`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`Derived files: ${registry.length} registered, every source present and every drift gate wired.`);
