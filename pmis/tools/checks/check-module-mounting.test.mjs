import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EXPECTED_CONTROLLER_ORDER, EXPECTED_PROVIDER_ORDER, bundleIdentifiers, mountingProblems,
} from './check-module-mounting.mjs';

function fixture() {
  const names = [...EXPECTED_CONTROLLER_ORDER, ...EXPECTED_PROVIDER_ORDER];
  const generated = names.map((n) => `export { ${n} };`).join('\n');
  const app = [
    `import {\n  ${names.join(',\n  ')},\n} from './modules.generated';`,
    'export function appModuleFor() {',
    '  @Module({',
    `    controllers: [${EXPECTED_CONTROLLER_ORDER.map((n) => `...${n}`).join(', ')}],`,
    `    providers: [${EXPECTED_PROVIDER_ORDER.map((n) => `...${n}`).join(', ')}],`,
    '  })',
    '  class AppModule {}',
    '  return AppModule;',
    '}',
  ].join('\n');
  const bundleTexts = names.map((n, i) => `export const ${n} = [Class${i}];`);
  return { generated, app, bundleTexts };
}

test('recorded mounting passes exactly', () => {
  assert.deepEqual(mountingProblems(fixture()), []);
});

test('reordered, missing, duplicated or bypassed mounting fails', () => {
  const reordered = fixture();
  reordered.app = reordered.app.replace(
    `...${EXPECTED_CONTROLLER_ORDER[0]}, ...${EXPECTED_CONTROLLER_ORDER[1]}`,
    `...${EXPECTED_CONTROLLER_ORDER[1]}, ...${EXPECTED_CONTROLLER_ORDER[0]}`);
  assert.match(mountingProblems(reordered).join('\n'), /mounting order differs/);

  const missing = fixture();
  missing.app = missing.app.replace(`...${EXPECTED_PROVIDER_ORDER[0]}, `, '');
  assert.match(mountingProblems(missing).join('\n'), /spread 0 times/);

  const duplicated = fixture();
  duplicated.bundleTexts.push(`export const ${EXPECTED_PROVIDER_ORDER[0]} = [Class1];`);
  assert.match(mountingProblems(duplicated).join('\n'), /duplicate DI token/);

  const bypass = fixture();
  bypass.app += "\nimport { X_PROVIDERS } from './x/x.providers';\n";
  assert.match(mountingProblems(bypass).join('\n'), /bypassing the generated registry/);
});

test('object providers contribute no bare identifier', () => {
  const ids = bundleIdentifiers(
    'export const A_PROVIDERS = [Svc, { provide: Port, useFactory: (s: Svc) => s, inject: [Svc] }];');
  assert.deepEqual(ids, [{ bundle: 'A_PROVIDERS', id: 'Svc' }]);
});
