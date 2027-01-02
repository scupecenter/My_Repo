import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkCiGates } from './check-ci-gates.mjs';

const good = {
  'pmis/docs/adr/README.md': '[12871](12871-specialist-surfaces.md)',
  'pmis/tools/quality/api-folders.json': '{"folders":["pmo-tail"]}',
  '.github/workflows/architecture-diagrams.yml': 'permissions:\n  contents: read\ngit diff --exit-code',
  '.github/workflows/mounted-docker-migrate.yml': 'on:\n  pull_request:\n  push:\nBASE_SHA: ${{ github.event.pull_request.base.sha }}\nBASE_SHA: ${{ github.event.pull_request.base.sha }}\nmigrate-both-upgrade-postgres\nUPGRADE_PGPORT: \'5433\'\n-c autovacuum=off\n-c autovacuum=off',
  'pmis/tools/checks/migrate-both-ways.sh': 'PGOPTIONS="-c max_parallel_workers_per_gather=0 -c jit=off"',
};
test('RUN-02 gate check passes on the fixed files', () => {
  assert.deepEqual(checkCiGates((p) => good[p]), []);
});
test('RUN-02 gate check names each regression', () => {
  const bad = { ...good, '.github/workflows/architecture-diagrams.yml': 'contents: write' };
  const problems = checkCiGates((p) => bad[p]);
  assert.equal(problems.length, 2);
});
test('ARC-05 gate check rejects a previous-head comparison ref', () => {
  const bad = { ...good, '.github/workflows/mounted-docker-migrate.yml': 'on:\n  pull_request:\nBEFORE_SHA: ${{ github.event.before }}\nmigrate-both-upgrade-postgres\nUPGRADE_PGPORT: \'5433\'\n-c autovacuum=off\n-c autovacuum=off' };
  const problems = checkCiGates((p) => bad[p]);
  assert.deepEqual(problems, ['ARC-05 previous-release ref must be pull_request.base.sha in both steps']);
});
test('ARC-05 gate check rejects a shared fresh/upgrade cluster', () => {
  const bad = { ...good, '.github/workflows/mounted-docker-migrate.yml': 'on:\n  pull_request:\n  push:\nBASE_SHA: ${{ github.event.pull_request.base.sha }}\nBASE_SHA: ${{ github.event.pull_request.base.sha }}\n-c autovacuum=off\n-c autovacuum=off' };
  const problems = checkCiGates((p) => bad[p]);
  assert.deepEqual(problems, ['ARC-05 fresh and upgrade must replay on isolated clusters (migrate-both-upgrade-postgres + UPGRADE_PGPORT)']);
});
test('ARC-05 gate check rejects a non-deterministic replay', () => {
  const bad = { ...good, 'pmis/tools/checks/migrate-both-ways.sh': 'bash migrate-both-ways.sh' };
  const problems = checkCiGates((p) => bad[p]);
  assert.deepEqual(problems, ['ARC-05 replay must be deterministic (autovacuum=off on both clusters, max_parallel_workers_per_gather=0 and jit=off in migrate-both-ways.sh)']);
});
