import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkChanged, classify, planRestack } from './hot-files.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const tool = join(here, 'hot-files.mjs');

test('hot files classify by kind with a no-loss resolution', () => {
  assert.equal(classify('pmis/CHANGELOG.md').kind, 'fragment-assembled');
  assert.equal(classify('pmis/docs/changelog-fragments/2026-12-21-x.md').kind, 'fragment');
  assert.equal(classify('pmis/docs/reference/relations-map.md').kind, 'generated');
  assert.match(classify('pmis/docs/reference/relations-map.md').regen, /generate-diagrams\.mjs/);
  assert.equal(classify('pmis/docs/reference/migration-reservations.md').resolution, 'union');
  assert.equal(classify('pmis/apps/web/package-lock.json').kind, 'lockfile');
  assert.equal(classify('pmis/contracts/openapi.yaml').kind, 'contract');
  assert.equal(classify('pmis/apps/api/src/app.ts'), null);
});

test('editing the assembled changelog directly is a violation; a fragment is not', () => {
  const bad = checkChanged(['pmis/CHANGELOG.md', 'pmis/apps/api/src/app.ts']);
  assert.equal(bad.violations.length, 1);
  assert.match(bad.violations[0], /changelog-fragments/);
  const good = checkChanged(['pmis/docs/changelog-fragments/2026-12-21-x.md']);
  assert.deepEqual(good.violations, []);
});

test('only carriers sharing a hot file with the merging one restack, plus their stack', () => {
  const carriers = [
    { number: 10, files: ['pmis/contracts/openapi.yaml', 'pmis/apps/api/src/a.ts'] },
    { number: 11, files: ['pmis/contracts/openapi.yaml'] },
    { number: 12, files: ['pmis/apps/web/src/b.tsx'] },
    { number: 13, base: 11, files: ['pmis/apps/web/src/c.tsx'] },
    { number: 14, files: ['pmis/apps/api/src/a.ts'] },
  ];
  const plan = planRestack(carriers, 10);
  assert.deepEqual(plan.affected, [11, 13]);
  assert.deepEqual(plan.untouched, [12, 14]);
  assert.deepEqual(plan.hotFiles, [{ path: 'pmis/contracts/openapi.yaml', carriers: [10, 11] }]);
});

test('CLI self-check proves the registry and union drivers exist in this tree', () => {
  const out = execFileSync('node', [tool, '--self-check'], { encoding: 'utf8' });
  assert.match(out, /hot-files self-check: ok/);
  const bad = spawnSync('node', [tool, '--check'], { input: 'pmis/CHANGELOG.md\n', encoding: 'utf8' });
  assert.equal(bad.status, 1);
  const good = spawnSync('node', [tool, '--check'], {
    input: 'pmis/docs/changelog-fragments/2026-12-21-x.md\n', encoding: 'utf8',
  });
  assert.equal(good.status, 0);
});
