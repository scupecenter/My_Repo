import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkEngines, BASELINES } from './check-engines-guards.mjs';

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'engines-guard-'));
  for (const [rel, body] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, body);
  }
  return root;
}

test('clean tree passes and counts baselines', () => {
  const root = fixture({
    'pmis/tools/checks/openapi-routes-baseline.txt': 'GET /a\nPOST /b\n',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
    'pmis/docs/reference/relations-map.md': '# map\n',
    'pmis/tools/quality/architecture/generate-diagrams.mjs': '// gen\n',
  });
  const { failures, counts } = checkEngines(root, { ...BASELINES, contractsTwins: [] });
  assert.deepEqual(failures, []);
  assert.equal(counts.openapiUnserved, 2);
  assert.equal(counts.deadWebExports, 0);
  assert.equal(counts.docsPair, 'present');
});

test('new outbox table, unsafe raw SQL and generated-contract drift fail', () => {
  const [a, b] = BASELINES.contractsTwins[0];
  const root = fixture({
    'pmis/apps/api/prisma/migrations/1_x/migration.sql':
      'CREATE TABLE public.brand_new_outbox (id uuid);',
    'pmis/apps/api/src/x/x.service.ts': 'const q = db.$queryRawUnsafe("select 1");',
    [a]: 'export const v = 1;\n',
    [b]: 'export const v = 2;\n',
    '.gitignore': `${a}\n`,
    'pmis/tools/checks/openapi-routes-baseline.txt': '',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
  });
  const { failures } = checkEngines(root, { ...BASELINES, contractsTwins: [[a, b]] });
  assert.equal(failures.length, 3);
  assert.match(failures.join('\n'), /brand_new_outbox/);
  assert.match(failures.join('\n'), /unsafe/);
  assert.match(failures.join('\n'), /generated shared contract drift/);
});

test('limit query without parseLimit fails', () => {
  const root = fixture({
    'pmis/apps/api/src/x/x.controller.ts':
      "const limit = Number(q['limit'] ?? 50);",
  });
  const { failures } = checkEngines(root, { ...BASELINES, contractsTwins: [] });
  assert.match(failures.join('\n'), /parseLimit/);
});

test('sham growth and missing canonical contract fail', () => {
  const [a, b] = BASELINES.contractsTwins[0];
  const root = fixture({
    'pmis/apps/api/src/x/x.service.ts': 'const label = "Sham EPM";',
    [a]: 'export const v = 1;\n',
    'pmis/tools/checks/openapi-routes-baseline.txt': '',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
  });
  const { failures } = checkEngines(root,
    { ...BASELINES, contractsTwins: [[a, b]], shamEpmMentions: 0 });
  assert.match(failures.join('\n'), /Sham EPM mentions grew/);
  assert.match(failures.join('\n'), /canonical shared contract missing/);
});
