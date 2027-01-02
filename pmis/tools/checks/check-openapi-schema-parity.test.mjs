// Self-test of check-openapi-schema-parity.mjs: builds a tiny fixture tree
// and runs the gate on it. Run: node --test tools/checks/check-openapi-schema-parity.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-openapi-schema-parity.mjs');

function run({ contract, schemaDts }) {
  const root = mkdtempSync(join(tmpdir(), 'oaparity-'));
  mkdirSync(join(root, 'contracts'), { recursive: true });
  writeFileSync(join(root, 'contracts/openapi.yaml'), contract);
  mkdirSync(join(root, 'apps/web/src/api'), { recursive: true });
  writeFileSync(join(root, 'apps/web/src/api/schema.d.ts'), schemaDts);
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, OPENAPI_SCHEMA_PARITY_ROOT: root }, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const contract = (paths) => `openapi: 3.1.0\npaths:\n${paths}components:\n  schemas: {}\n`;
const op = (path, method) => `  ${path}:\n    ${method}:\n      responses: { '200': { description: ok } }\n`;
const client = (entries) => `export interface paths {\n${entries}}\n`;
const entry = (path, methods) => `    "${path}": {\n${methods}    };\n`;
const method = (name, id) => `        ${name}: operations["${id}"];\n`;

test('identical paths and operations pass', () => {
  const r = run({
    contract: contract(op('/things', 'get') + op('/things/{id}', 'delete')),
    schemaDts: client(entry('/things', method('get', 'listThings')) + entry('/things/{id}', method('delete', 'deleteThing') + '        post?: never;\n')),
  });
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /2 paths, 2 operations/);
});

test('a contract operation missing from the generated client fails', () => {
  const r = run({
    contract: contract(op('/things', 'get') + `    post:\n      responses: { '200': { description: ok } }\n`),
    schemaDts: client(entry('/things', method('get', 'listThings') + '        post?: never;\n')),
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /schema\.d\.ts missing OpenAPI operation POST \/things/);
});

test('a generated path or operation absent from the contract fails', () => {
  const r = run({
    contract: contract(op('/things', 'get')),
    schemaDts: client(entry('/things', method('get', 'listThings')) + entry('/ghost', method('get', 'ghost'))),
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /schema\.d\.ts has path not in OpenAPI \/ghost/);
  assert.match(r.out, /schema\.d\.ts has operation not in OpenAPI GET \/ghost/);
});

test('a duplicated contract path fails instead of hiding in the set', () => {
  const r = run({
    contract: contract(op('/things', 'get') + op('/things', 'get')),
    schemaDts: client(entry('/things', method('get', 'listThings'))),
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /duplicate OpenAPI path \/things/);
});
