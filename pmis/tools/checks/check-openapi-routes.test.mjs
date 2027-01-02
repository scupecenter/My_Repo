// Self-test of check-openapi-routes.mjs: builds a tiny fixture tree and runs
// the gate on it. Run: node --test tools/checks/check-openapi-routes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-openapi-routes.mjs');

function run({ controllers = {}, contract = '', baseline = '', dupBaseline = '' }) {
  const root = mkdtempSync(join(tmpdir(), 'oaroutes-'));
  for (const [name, text] of Object.entries(controllers)) {
    const file = join(root, 'apps/api/src', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  }
  mkdirSync(join(root, 'contracts'), { recursive: true });
  writeFileSync(join(root, 'contracts/openapi.yaml'), contract);
  mkdirSync(join(root, 'tools/checks'), { recursive: true });
  writeFileSync(join(root, 'tools/checks/openapi-routes-baseline.txt'), baseline);
  writeFileSync(join(root, 'tools/checks/duplicate-routes-baseline.txt'), dupBaseline);
  const r = spawnSync(process.execPath, [script], { env: { ...process.env, OPENAPI_ROUTES_ROOT: root }, encoding: 'utf8' });
  return { code: r.status, out: `${r.stdout}${r.stderr}` };
}

const contract = (paths) => `openapi: 3.1.0\npaths:\n${paths}components:\n  schemas: {}\n`;
const op = (path, method) => `  ${path}:\n    ${method}:\n      responses: { '200': { description: ok } }\n`;

test('prefix, array prefix, inheritance and a baselined contract-only operation pass', () => {
  const r = run({
    controllers: {
      'base.ts': `export abstract class SettingBase {\n  @Get() async get() {}\n  @Put() async put() {}\n}\n`,
      'a.controller.ts': `import { SettingBase } from './base';\n// The subclass owns only the route (@Controller('settings/<area>')).\n@Controller('settings/area')\nexport class AreaController extends SettingBase {}\n`,
      'b.controller.ts': `@Controller(['site-master', 'site360'])\nexport class SiteController {\n  @Get('rows/:id') async rows() {}\n  @Post() async make() {}\n}\n`,
    },
    contract: contract(
      op('/settings/area', 'get') + op('/settings/area', 'put') +
      op('/site-master/rows/{row_id}', 'get') + op('/site360/rows/{row_id}', 'get') +
      op('/site-master', 'post') + op('/site360', 'post') +
      op('/auth/login', 'get'),
    ),
    baseline: 'GET /auth/login # documented, not served\n',
  });
  assert.equal(r.code, 0, r.out);
});

test('a served route missing from the contract fails', () => {
  const r = run({
    controllers: { 'a.controller.ts': `@Controller()\nexport class A {\n  @Get('ai/design48/pmo14/surface') async surface() {}\n}\n` },
    contract: contract(op('/other', 'get')),
    baseline: 'GET /other\n',
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /served route missing.*GET \/ai\/design48\/pmo14\/surface/);
});

test('Nest concatenates prefix and leading-slash path, so the settings door is not where it looks', () => {
  const r = run({
    controllers: {
      'c.controller.ts': `@Controller('client-errors')\nexport class C {\n  @Post() async report() {}\n  @Get('/settings/client-errors') async settings() {}\n}\n`,
    },
    contract: contract(op('/client-errors', 'post') + op('/settings/client-errors', 'get')),
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /GET \/client-errors\/settings\/client-errors/);
  assert.match(r.out, /contract operation no controller serves: GET \/settings\/client-errors/);
});

test('a contract operation outside the baseline fails, and a stale baseline line fails', () => {
  const missing = run({ controllers: {}, contract: contract(op('/gone', 'get')) });
  assert.notEqual(missing.code, 0);
  assert.match(missing.out, /contract operation no controller serves: GET \/gone/);

  const stale = run({
    controllers: { 'a.controller.ts': `@Controller()\nexport class A {\n  @Get('here') async here() {}\n}\n` },
    contract: contract(op('/here', 'get')),
    baseline: 'GET /here\n',
  });
  assert.notEqual(stale.code, 0);
  assert.match(stale.out, /stale openapi-routes-baseline\.txt line/);
});

test('an unparseable route decorator fails loudly instead of being skipped', () => {
  const r = run({
    controllers: { 'a.controller.ts': `const P = 'x';\n@Controller()\nexport class A {\n  @Get(P) async x() {}\n}\n` },
    contract: contract(''),
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /unparseable route decorator/);
});

test('a duplicate method+path in two controllers fails (MRG-04)', () => {
  const r = run({
    controllers: {
      'a.controller.ts': `@Controller()\nexport class A {\n  @Get('settings/ai') async a() {}\n}\n`,
      'b.controller.ts': `@Controller('settings')\nexport class B {\n  @Get('ai') async b() {}\n}\n`,
    },
    contract: contract(op('/settings/ai', 'get')),
  });
  assert.notEqual(r.code, 0);
  assert.match(r.out, /duplicate route GET \/settings\/ai declared 2 times/);
});

test('a duplicate at the baseline count passes, above it and stale lines fail', () => {
  const controllers = {
    'a.controller.ts': `@Controller()\nexport class A {\n  @Put('settings/ai/key') async a() {}\n}\n`,
    'b.controller.ts': `@Controller()\nexport class B {\n  @Put('settings/ai/key') async b() {}\n}\n`,
  };
  const atBaseline = run({
    controllers,
    contract: contract(op('/settings/ai/key', 'put')),
    dupBaseline: '2 PUT /settings/ai/key\n',
  });
  assert.equal(atBaseline.code, 0, atBaseline.out);

  const above = run({
    controllers: {
      ...controllers,
      'c.controller.ts': `@Controller()\nexport class C {\n  @Put('settings/ai/key') async c() {}\n}\n`,
    },
    contract: contract(op('/settings/ai/key', 'put')),
    dupBaseline: '2 PUT /settings/ai/key\n',
  });
  assert.notEqual(above.code, 0);
  assert.match(above.out, /above the baseline count 2/);

  const stale = run({
    controllers: { 'a.controller.ts': controllers['a.controller.ts'] },
    contract: contract(op('/settings/ai/key', 'put')),
    dupBaseline: '2 PUT /settings/ai/key\n',
  });
  assert.notEqual(stale.code, 0);
  assert.match(stale.out, /stale duplicate-routes-baseline\.txt line/);
});
