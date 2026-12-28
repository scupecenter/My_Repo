import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { render, scanBundles } from './gen-modules.mjs';

test('scan finds area bundles and render collects them in file order', () => {
  const src = mkdtempSync(join(tmpdir(), 'gen-modules-'));
  mkdirSync(join(src, 'zeta'));
  mkdirSync(join(src, 'alpha'));
  writeFileSync(join(src, 'zeta', 'zeta.providers.ts'),
    'export const ZETA_CONTROLLERS = [];\nexport const ZETA_PROVIDERS = [];\n');
  writeFileSync(join(src, 'alpha', 'alpha.providers.ts'),
    'export const ALPHA_PROVIDERS = [];\nexport const helper = 1;\n');
  writeFileSync(join(src, 'alpha', 'other.ts'), 'export const OTHER_CONTROLLERS = [];\n');
  mkdirSync(join(src, 'mid'));
  writeFileSync(join(src, 'mid', 'mid.module-providers.ts'),
    'export const MID_CONTROLLERS = [];\nexport const MID_PROVIDERS = [];\n');
  const bundles = scanBundles(src);
  assert.deepEqual(bundles.map((b) => b.file), ['alpha/alpha.providers', 'mid/mid.module-providers', 'zeta/zeta.providers']);
  const out = render(bundles);
  assert.match(out, /import \{ ALPHA_PROVIDERS \} from '\.\/alpha\/alpha\.providers';/);
  assert.match(out, /AREA_CONTROLLERS = \[\.\.\.MID_CONTROLLERS, \.\.\.ZETA_CONTROLLERS\]/);
  assert.match(out, /AREA_PROVIDERS = \[\.\.\.ALPHA_PROVIDERS, \.\.\.MID_PROVIDERS, \.\.\.ZETA_PROVIDERS\]/);
});
