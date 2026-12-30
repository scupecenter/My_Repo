// Unit tests for the MRG-03 mounted guard parsers (fixtures only, no repo scan).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decoratedClasses, registeredClasses, settingsRoutes, settingsTabKeys, specifiers } from './check-mounted.mjs';

test('decoratedClasses finds controllers/injectables, skips abstract bases', () => {
  const text = `
    @Controller('a') export class AController {}
    @Injectable() @Other({ x: 1 }) export class BService {}
    @Injectable() export abstract class BaseService {}
    export class Plain {}`;
  assert.deepEqual(decoratedClasses(text), ['AController', 'BService']);
});

test('specifiers covers static, dynamic and re-export imports', () => {
  const text = `import { A } from './a';\nconst B = lazy(() => import('@/pages/B'));\nexport { C } from './c';`;
  assert.deepEqual(specifiers(text).sort(), ['./a', './c', '@/pages/B']);
});

test('settingsRoutes nests tab/section and ignores element JSX', () => {
  const text = `<Routes><Route element={<Layout />}>
    <Route path="data" element={<TabFrame tab="data" />}>
      <Route index element={<Navigate to="x" replace />} />
      <Route path="health" element={<><Health /></>} />
    </Route>
    <Route path="access" element={<AccessHub />} />
  </Route></Routes>`;
  assert.deepEqual(settingsRoutes(text), ['data', 'data/health', 'access']);
});

test('settingsTabKeys reads tabs, advanced tabs and sections', () => {
  const text = `export const SETTINGS_TABS = [
    { key: 'data', advanced: true, sections: [{ key: 'health', adminOnly: true }] },
    { key: 'access', sections: [] }];`;
  assert.deepEqual(settingsTabKeys(text), ['data', 'data/health', 'access']);
});

test('registeredClasses follows a re-export barrel to the defining bundle', () => {
  const apiSrc = mkdtempSync(join(tmpdir(), 'mounted-'));
  mkdirSync(join(apiSrc, 'area'));
  writeFileSync(join(apiSrc, 'app.module.ts'), `
    import { AREA_CONTROLLERS } from './modules.generated';
    @Module({ controllers: [...AREA_CONTROLLERS, DirectController], providers: [] })
    export class AppModule {}`);
  writeFileSync(join(apiSrc, 'modules.generated.ts'), `
    import { AREA_CONTROLLERS } from './area/area.providers';
    export { AREA_CONTROLLERS };`);
  writeFileSync(join(apiSrc, 'area', 'area.providers.ts'), `
    import { BundledController } from './bundled.controller';
    export const AREA_CONTROLLERS = [BundledController];`);
  const mounted = registeredClasses(apiSrc);
  assert.ok(mounted.has('BundledController'), 'bundled through the barrel');
  assert.ok(mounted.has('DirectController'), 'direct registration');
  assert.ok(!mounted.has('NeverMountedController'), 'unmounted stays unmounted');
});
