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
    'pmis/tools/checks/openapi-routes-baseline.txt': '',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
    'pmis/docs/reference/relations-map.md': '# map\n',
    'pmis/tools/quality/architecture/generate-diagrams.mjs': '// gen\n',
  });
  const { failures, counts } = checkEngines(root, { ...BASELINES, contractsTwins: [] });
  assert.deepEqual(failures, []);
  assert.equal(counts.openapiUnserved, 0);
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

test('live counting: dropped tables and guard triggers no longer count', () => {
  const root = fixture({
    'pmis/apps/api/prisma/migrations/1_a/migration.sql':
      'CREATE TABLE public.ai48_settings (id int); CREATE TABLE public.settings (key text);'
      + ' CREATE TRIGGER b_settings_x BEFORE INSERT ON settings FOR EACH ROW WHEN (NEW.key = \'x\') EXECUTE FUNCTION settings_guarded_keys();',
    'pmis/apps/api/prisma/migrations/9999996_b/migration.sql':
      "DROP TABLE public.ai48_settings; CREATE TABLE public.settings_history (id int);"
      + " DO $$ BEGIN EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.settings', t) "
      + "FROM pg_trigger tg JOIN pg_proc p ON p.oid = tg.tgfoid WHERE p.proname = 'settings_guarded_keys'; END $$;"
      + ' CREATE TRIGGER b_settings_central_guard BEFORE INSERT ON settings FOR EACH ROW EXECUTE FUNCTION settings_guarded_keys();',
    'pmis/tools/checks/openapi-routes-baseline.txt': '',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
  });
  const { failures, counts } = checkEngines(root, { ...BASELINES, contractsTwins: [] });
  assert.deepEqual(failures, []);
  assert.equal(counts.settingsTables, 2); // settings + settings_history, ai48_settings dropped
  assert.equal(counts.distinctTriggers, 1); // the one central guard
});

test('live trigger growth above the baseline fails', () => {
  const root = fixture({
    'pmis/apps/api/prisma/migrations/1_a/migration.sql':
      'CREATE TRIGGER a_trg BEFORE INSERT ON a FOR EACH ROW EXECUTE FUNCTION a_fn();'
      + ' CREATE TRIGGER b_trg BEFORE INSERT ON b FOR EACH ROW EXECUTE FUNCTION b_fn();',
    'pmis/tools/checks/openapi-routes-baseline.txt': '',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
  });
  const { failures, counts } = checkEngines(root,
    { ...BASELINES, contractsTwins: [], distinctTriggers: 1 });
  assert.equal(counts.distinctTriggers, 2);
  assert.match(failures.join('\n'), /live triggers grew to 2 \(baseline 1\)/);
});

test('controller route growth above the baseline fails', () => {
  const root = fixture({
    'pmis/apps/api/src/x/x.controller.ts':
      "@Controller('x') class X { @Get() a() {} @Patch(':id') b() {} }",
    'pmis/tools/checks/openapi-routes-baseline.txt': '',
    'pmis/tools/checks/dead-web-exports-baseline.txt': '',
  });
  const { failures, counts } = checkEngines(root,
    { ...BASELINES, contractsTwins: [], controllerRoutes: 1 });
  assert.equal(counts.controllerRoutes, 2);
  assert.match(failures.join('\n'), /controller routes grew to 2 \(baseline 1\)/);
});
