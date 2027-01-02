import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCiGates } from './check-ci-gates.mjs';

const good = {
  'pmis/docs/adr/README.md': '[12871](12871-specialist-surfaces.md)',
  'pmis/tools/quality/api-folders.json': '{"folders":["pmo-tail"]}',
  '.github/workflows/architecture-diagrams.yml': 'permissions:\n  contents: read\ngit diff --exit-code',
  '.github/workflows/mounted-docker-migrate.yml': 'on:\n  pull_request:\n  push:',
};
test('RUN-02 gate check passes on the fixed files', () => {
  assert.deepEqual(checkCiGates((p) => good[p]), []);
});
test('RUN-02 gate check names each regression', () => {
  const bad = { ...good, '.github/workflows/architecture-diagrams.yml': 'contents: write' };
  const problems = checkCiGates((p) => bad[p]);
  assert.equal(problems.length, 2);
});
