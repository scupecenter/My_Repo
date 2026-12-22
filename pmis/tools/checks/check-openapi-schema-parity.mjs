#!/usr/bin/env node
// OpenAPI <-> generated client parity gate, inside the required OpenAPI
// contract lint job (one of the 8 required pull-request checks; no ninth
// check). contracts/openapi.yaml is the contract source and
// apps/web/src/api/schema.d.ts its generated mirror (gen:api): every path
// and every operation must exist on both sides exactly, so a contract edit
// without regenerating the client — or a hand edit of the generated file —
// fails the pull request, not only the nightly quality-tools run where
// check-architecture.mjs repeats this comparison. The operation comparison
// itself is the shared contractOperationDrift owner; this gate adds the
// path-set comparison (a path with no operation on one side is drift too)
// and refuses a duplicate path or operation, which a set comparison would
// otherwise hide.
// Run: node tools/checks/check-openapi-schema-parity.mjs
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { contractOperationDrift } from '../quality/architecture/module-boundaries.mjs';

const root = process.env.OPENAPI_SCHEMA_PARITY_ROOT || join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const openapi = readFileSync(join(root, 'contracts/openapi.yaml'), 'utf8');
const schemaDts = readFileSync(join(root, 'apps/web/src/api/schema.d.ts'), 'utf8');

const failures = [...contractOperationDrift(openapi, schemaDts)];

function pathsOf(text, pattern, label) {
  const seen = new Map();
  for (const m of text.matchAll(pattern)) {
    if (seen.has(m[1])) failures.push(`duplicate ${label} path ${m[1]}; parity cannot be read from a duplicated declaration`);
    seen.set(m[1], (seen.get(m[1]) || 0) + 1);
  }
  return new Set(seen.keys());
}

const contractPaths = pathsOf(openapi, /^ {2}(\/\S+):\s*$/gm, 'OpenAPI');
const generatedPaths = pathsOf(schemaDts, /^ {4}"(\/[^"]+)": \{/gm, 'schema.d.ts');
for (const p of [...contractPaths].sort()) {
  if (!generatedPaths.has(p)) failures.push(`schema.d.ts missing OpenAPI path ${p}; run gen:api`);
}
for (const p of [...generatedPaths].sort()) {
  if (!contractPaths.has(p)) failures.push(`schema.d.ts has path not in OpenAPI ${p}; run gen:api`);
}

const operations = (openapi.match(/^ {4}(get|post|put|patch|delete|head|options):/gm) || []).length;
if (failures.length) {
  console.error(`openapi schema parity gate: ${failures.length} failure(s)`);
  for (const f of failures) console.error(`- ${f}`);
  process.exit(1);
}
console.log(`openapi schema parity gate: OK (${contractPaths.size} paths, ${operations} operations, contract == schema.d.ts)`);
