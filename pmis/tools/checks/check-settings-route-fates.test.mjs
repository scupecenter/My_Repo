import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findFateViolations, servedSettingsRoutes, webSettingsCallers } from './check-settings-route-fates.mjs';

const api = [{
  path: 'pmis/apps/api/src/settings/demo.controller.ts',
  content: `@Controller('settings/demo')
export class DemoController {
  @Get() get() {}
  @Put('value') put() {}
  @Post('tick') tick() {}
}`,
}];

test('served settings routes include the prefix and inherited base routes', () => {
  const served = servedSettingsRoutes([
    ...api,
    {
      path: 'pmis/apps/api/src/settings/base.ts',
      content: `export abstract class VersionedSettingController {
  @Get() get() {}
  @Put() put() {}
}`,
    },
    {
      path: 'pmis/apps/api/src/settings/versioned.controller.ts',
      content: `@Controller('settings/versioned')
export class VersionedController extends VersionedSettingController {}`,
    },
    {
      path: 'pmis/apps/api/src/dashboard/goals.controller.ts',
      content: `@Controller('dashboard')
export class GoalsController { @Get() get() {} }`,
    },
  ]);
  assert.deepEqual([...served.keys()].sort(), [
    'GET /settings/demo',
    'GET /settings/versioned',
    'POST /settings/demo/tick',
    'PUT /settings/demo/value',
    'PUT /settings/versioned',
  ]);
});

test('web callers are computed from api calls, constants and action unions', () => {
  const callers = webSettingsCallers([{
    path: 'pmis/apps/web/src/api/demo.ts',
    content: `
      const BASE = '/settings/demo';
      export const useDemo = () => api.get(BASE);
      export const useSave = () => api.put(\`\${BASE}/value\`, { body: {} });
      export const useAct = (action: 'tick' | 'tock') => api.post(\`/settings/demo/\${action}\`, { body: {} });
    `,
  }]);
  assert.deepEqual([...callers.keys()].sort(), [
    'GET /settings/demo',
    'POST /settings/demo/tick',
    'POST /settings/demo/tock',
    'PUT /settings/demo/value',
  ]);
});

test('a new served route without a declared fate fails', () => {
  const served = servedSettingsRoutes(api);
  const callers = webSettingsCallers([{
    path: 'pmis/apps/web/src/api/demo.ts',
    content: `export const useDemo = () => api.get('/settings/demo');`,
  }]);
  const violations = findFateViolations(served, callers, {
    routes: { 'GET /settings/demo': { fate: 'ui' } },
  });
  assert.equal(violations.length, 2);
  assert.match(violations[0], /no declared fate/);
});

test('ui without a caller and api-only with a caller both fail', () => {
  const served = servedSettingsRoutes(api);
  const callers = webSettingsCallers([{
    path: 'pmis/apps/web/src/api/demo.ts',
    content: `export const useDemo = () => api.get('/settings/demo');`,
  }]);
  const violations = findFateViolations(served, callers, {
    routes: {
      'GET /settings/demo': { fate: 'api-only', reason: 'operational: scheduler door, never a screen' },
      'PUT /settings/demo/value': { fate: 'ui' },
      'POST /settings/demo/tick': { fate: 'api-only', reason: 'operational: scheduler tick, never a screen' },
      'GET /settings/stale': { fate: 'ui' },
    },
  });
  assert.equal(violations.length, 3);
  assert.match(violations[0], /reclassify it "ui"/);
  assert.match(violations[1], /no production web caller/);
  assert.match(violations[2], /stale manifest row/);
});

test('api-only needs a categorised reason', () => {
  const served = servedSettingsRoutes(api);
  const violations = findFateViolations(served, new Map(), {
    routes: {
      'GET /settings/demo': { fate: 'api-only', reason: 'because' },
      'PUT /settings/demo/value': { fate: 'api-only', reason: 'contract: document write for API consumers' },
      'POST /settings/demo/tick': { fate: 'api-only', reason: 'operational: scheduler tick, never a screen' },
    },
  });
  assert.equal(violations.length, 1);
  assert.match(violations[0], /categorised|category/);
});
