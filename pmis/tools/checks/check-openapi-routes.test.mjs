// Self-test of check-openapi-routes.mjs: builds a tiny fixture tree and runs
// the gate on it. Run: node --test tools/checks/check-openapi-routes.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const script = join(dirname(fileURLToPath(import.meta.url)), 'check-openapi-routes.mjs');

function run({ controllers = {}, contract = '', baseline = '' }) {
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

// Regression (merged-fix item 9): the saved initiation resource drafts are
// served only at the long path (PmoInitiationResourceDraftsController:
// @Controller('pmo/initiation-resource-drafts') + 'initiation-ai-drafts').
// The short path was documented a second time, baselined as unserved, and
// called by the web settings page, so the panel always hit a 404. The web
// caller, the contract and the baseline must all name the served path only;
// the short path must not come back in any of the three.
test('initiation resource drafts: web, contract and baseline name only the served path', () => {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const served = '/pmo/initiation-resource-drafts/initiation-ai-drafts';
  const contractText = readFileSync(join(root, 'contracts/openapi.yaml'), 'utf8');
  const baselineText = readFileSync(join(root, 'tools/checks/openapi-routes-baseline.txt'), 'utf8');
  const webText = readFileSync(join(root, 'apps/web/src/pages/settings/PmoAllocationSettings.tsx'), 'utf8');
  // Served operations stay documented (no consumer of the long path breaks).
  for (const suffix of ['', '/{id}', '/{id}/transition']) {
    assert.match(contractText, new RegExp(`^  ${served.replaceAll('/', '\\/')}${suffix.replaceAll('/', '\\/').replaceAll('{', '\\{').replaceAll('}', '\\}')}:$`, 'm'),
      `contract must document served path ${served}${suffix}`);
  }
  // The duplicate short-path documentation and its baseline lines are gone.
  assert.doesNotMatch(contractText, /^  \/pmo\/initiation-resource-drafts(\/\{id\}(\/transition)?)?:$/m,
    'contract must not document the unserved short path');
  assert.doesNotMatch(baselineText, /\/pmo\/initiation-resource-drafts(\s|\/|$)/m,
    'baseline must not list initiation-resource-drafts');
  // The web panel calls the served path (list GET and {id}/transition POST
  // are built from this endpoint by InitiationDraftsPanel).
  assert.match(webText, new RegExp(`endpoint="${served}"`),
    'web settings page must call the served drafts path');
  assert.doesNotMatch(webText, /endpoint="\/pmo\/initiation-resource-drafts"/,
    'web settings page must not call the unserved short path');
  // The redocly ambiguous-paths ignore existed only for the short/long pair;
  // with the short path gone the entry (and its proof comment) must not linger.
  const ignoreText = readFileSync(join(root, 'contracts/.redocly.lint-ignore.yaml'), 'utf8');
  assert.doesNotMatch(ignoreText, /initiation-resource-drafts/,
    'redocly ignore must not keep the orphaned initiation entry');
});
