import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkUnification } from './check-unification-guards.mjs';

const baseline = {
  proposalDecisionTables: ['structure_proposals', 'plc_decisions'],
  ruleEngineFiles: ['pmis/apps/api/src/settings/alert-rules.service.ts'],
  tableComponents: ['TableEngine.tsx', 'StandardTable.tsx'],
  channelAdapterFiles: ['pmis/apps/api/src/notifications/channel-registry.ts'],
  adminSetFunctions: ['admin_set_existing'],
  settingsPages: ['ExistingSettings.tsx'],
  processEnvFiles: ['pmis/apps/api/src/config/config.ts'],
  settingsChangedEmitterFiles: [],
  makeVaultFiles: [],
  pmoFacades: { planning: ['pmo-wbs'], governance: [], risk: ['pmo-risk'], reporting: [] },
};
const arch = { rawSqlOutsideDbEngines: ['pmis/apps/api/src/legacy/old.service.ts'], pmoDirectDb: [] };

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'unify-'));
  for (const [path, text] of Object.entries(files)) {
    const full = join(root, path);
    mkdirSync(join(full, '..'), { recursive: true });
    writeFileSync(full, text);
  }
  return root;
}
const clean = {
  'pmis/apps/api/src/settings/alert-rules.service.ts': 'export const x = "admin_set_existing structure_proposals steering_decisions";',
  'pmis/apps/api/src/legacy/old.service.ts': 'const q = db.$queryRaw; ',
  'pmis/apps/api/src/pmo-wbs/a.ts': 'export const a = 1;',
  'pmis/apps/api/src/pmo-risk/b.ts': 'export const b = 1;',
  'pmis/apps/web/src/components/TableEngine.tsx': "import { createTable } from '@tanstack/react-table';",
  'pmis/apps/web/src/components/StandardTable.tsx': 'export const t = 1;',
  'pmis/apps/web/src/pages/settings/ExistingSettings.tsx': 'export const s = 1;',
};

test('clean tree passes', () => {
  assert.deepEqual(checkUnification(fixture(clean), baseline, arch), []);
});

test('new raw SQL outside db/engines fails (area 4)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/orders/o.service.ts': 'db.$queryRaw`SELECT 1`;' });
  const f = checkUnification(root, baseline, arch);
  assert.equal(f.length, 1);
  assert.match(f[0], /new raw SQL/);
});

test('new PMO direct DbService import fails (area 4)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/pmo-wbs/c.ts': "import { DbService } from '../db/db.service';" });
  assert.match(checkUnification(root, baseline, arch)[0], /direct PMO->DbService/);
});

test('new proposals table outside steering_* fails (guardrail 1)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/x/x.service.ts': 'const t = "budget_proposals";' });
  assert.match(checkUnification(root, baseline, arch)[0], /budget_proposals/);
});

test('routing config keys naming a baselined table are not tables (guardrail 1)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/api/src/steering-committee/s.service.ts':
      'const schema = { route_proposals_to_plc_decisions: z.boolean(), route_votes_to_plc_decisions: z.boolean() };'
      + ' const body = { "route_proposals_to_plc_decisions": true };',
  });
  assert.deepEqual(checkUnification(root, baseline, arch), []);
});

test('SQL reference to a new decisions table fails (guardrail 1)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/api/src/db/q.ts': 'const q = `SELECT * FROM budget_decisions JOIN public.vote_proposals ON true`;',
  });
  const f = checkUnification(root, baseline, arch);
  assert.equal(f.length, 2);
  assert.match(f.join('\n'), /budget_decisions/);
  assert.match(f.join('\n'), /vote_proposals/);
});

test('CREATE TABLE with a routing-style name still fails (guardrail 1)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/api/prisma/migrations/9999_routing/migration.sql':
      'CREATE TABLE IF NOT EXISTS public.route_proposals_to_plc_decisions (id int);',
  });
  assert.match(checkUnification(root, baseline, arch)[0], /route_proposals_to_plc_decisions/);
});

test('new rule-engine file fails (guardrail 1)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/jobs/rule-engine.service.ts': 'export const r = 1;' });
  assert.match(checkUnification(root, baseline, arch)[0], /rule-engine file/);
});

test('new table component and stray TanStack import fail (area 6)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/web/src/components/FancyTable.tsx': "import { createTable } from '@tanstack/react-table';",
  });
  const f = checkUnification(root, baseline, arch);
  assert.equal(f.length, 2);
});

test('new channel adapter outside the registry fails (area 3)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/mail/telegram.adapter.ts': 'export const a = 1;' });
  assert.match(checkUnification(root, baseline, arch)[0], /channel adapter/);
});

test('new admin_set_* door and settings page fail (guardrail 2)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/api/src/settings/new.service.ts': 'const fn = "admin_set_brand_new";',
    'pmis/apps/web/src/pages/settings/BrandNewSettings.tsx': 'export const s = 1;',
  });
  const f = checkUnification(root, baseline, arch);
  assert.equal(f.length, 2);
  assert.match(f.join('\n'), /admin_set_brand_new/);
  assert.match(f.join('\n'), /BrandNewSettings/);
});

test('PMO folder in no facade, or in two, fails (area 8)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/pmo-new/d.ts': 'export const d = 1;' });
  assert.match(checkUnification(root, baseline, arch)[0], /no facade/);
  const dup = { ...baseline, pmoFacades: { ...baseline.pmoFacades, governance: ['pmo-wbs'] } };
  assert.match(checkUnification(fixture(clean), dup, arch)[0], /two facades/);
});

test('second settings_changed emitter in TypeScript fails (decisions 782/783)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/x/x.service.ts': "db.$queryRaw`SELECT automation_emit_event('settings', 'settings_changed', $1::jsonb, $2)`;" });
  assert.match(checkUnification(root, baseline, arch).join('\n'), /second settings_changed emitter/);
});

test('direct makeVault construction fails (decisions 782/783)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/x/x.service.ts': 'const v = makeVault(keys, legacy);' });
  assert.match(checkUnification(root, baseline, arch).join('\n'), /direct makeVault/);
});

test('new direct process.env reader fails (decisions 782/783)', () => {
  const root = fixture({ ...clean, 'pmis/apps/api/src/x/x.service.ts': 'const t = process.env.SOME_TTL;' });
  assert.match(checkUnification(root, baseline, arch).join('\n'), /new direct process\.env reader/);
});

test('duplicate controller route fails (decisions 782/783)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/api/src/a/a.controller.ts': "@Controller('things') export class A { @Get('list') list() {} }",
    'pmis/apps/api/src/b/b.controller.ts': "@Controller('things') export class B { @Get('list') list() {} }",
  });
  assert.match(checkUnification(root, baseline, arch).join('\n'), /duplicate controller route GET \/things\/list/);
});

test('new parallel settings table after 12730 fails (decisions 782/783)', () => {
  const root = fixture({
    ...clean,
    'pmis/apps/api/prisma/migrations/12740_new_thing/migration.sql': 'CREATE TABLE public.thing_settings (id uuid PRIMARY KEY);',
  });
  assert.match(checkUnification(root, baseline, arch).join('\n'), /new parallel settings table thing_settings/);
});
test('new direct process.env reader fails; named infra exceptions pass (items 334/335)', () => {
  const withEnv = { ...clean, 'pmis/apps/api/src/orders/o.service.ts': 'export const v = process.env.SOME_FLAG;' };
  const f = checkUnification(fixture(withEnv), baseline, arch);
  assert.equal(f.length, 1);
  assert.match(f[0], /new direct process\.env reader/);
  const excepted = {
    ...baseline,
    processEnvFiles: [],
    processEnvInfraExceptions: ['pmis/apps/api/src/orders/o.service.ts'],
  };
  assert.deepEqual(checkUnification(fixture(withEnv), excepted, arch), []);
});

test('merged 9999998 per-key triggers exempt, later per-key trigger fails (union #4529)', () => {
  const merged = {
    ...clean,
    'pmis/apps/api/prisma/migrations/9999998_workspace_external_name/migration.sql':
      "CREATE TRIGGER b_settings_ui_product_name BEFORE INSERT ON settings FOR EACH ROW WHEN (NEW.key = 'ui.product_name') EXECUTE FUNCTION settings_guarded_keys();",
  };
  assert.deepEqual(checkUnification(fixture(merged), baseline, arch), []);
  const later = {
    ...clean,
    'pmis/apps/api/prisma/migrations/9999999_new_thing/migration.sql':
      "CREATE TRIGGER b_settings_x BEFORE INSERT ON settings FOR EACH ROW WHEN (NEW.key = 'x') EXECUTE FUNCTION settings_guarded_keys();",
  };
  assert.match(checkUnification(fixture(later), baseline, arch).join('\n'), /new per-key settings guard trigger/);
});
