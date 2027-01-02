// RUN-02 gate check: verify the workflow files still carry the fixes that
// turned main red (ADR index, api folders, check-only diagrams, first-install
// gates on pull requests). Run: node pmis/tools/checks/check-ci-gates.mjs
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export function checkCiGates(read) {
  const problems = [];
  const adr = read('pmis/docs/adr/README.md');
  if (!adr.includes('12871-specialist-surfaces.md')) problems.push('ADR 12871 missing from the index');
  const folders = JSON.parse(read('pmis/tools/quality/api-folders.json'));
  if (!folders.folders.includes('pmo-tail')) problems.push('pmo-tail missing from api-folders.json');
  const diagrams = read('.github/workflows/architecture-diagrams.yml');
  if (diagrams.includes('contents: write')) problems.push('architecture diagrams must be check only (no push to protected main)');
  if (!diagrams.includes('git diff --exit-code')) problems.push('architecture diagrams must fail on drift');
  const mounted = read('.github/workflows/mounted-docker-migrate.yml');
  if (!mounted.includes('pull_request:')) problems.push('Docker/migrate gates must report on pull requests');
  // ARC-05: both previous-release steps (extract + checksum guard) must
  // compare against pull_request.base.sha; github.event.before is the
  // previous PR head and must never be the pull-request comparison ref.
  const baseShaRefs = mounted.split('BASE_SHA: ${{ github.event.pull_request.base.sha }}').length - 1;
  if (baseShaRefs < 2) problems.push('ARC-05 previous-release ref must be pull_request.base.sha in both steps');
  // ARC-05 cluster isolation: roles are cluster-global and 8853/9403 mutate
  // them mid-replay, so the upgrade path must replay on its own virgin
  // cluster (second container + UPGRADE_PGPORT), never the fresh cluster.
  if (!mounted.includes('migrate-both-upgrade-postgres') || !mounted.includes('UPGRADE_PGPORT:')) {
    problems.push('ARC-05 fresh and upgrade must replay on isolated clusters (migrate-both-upgrade-postgres + UPGRADE_PGPORT)');
  }
  // ARC-05 deterministic replay (#4658): isolation alone still diverged
  // intermittently by 2 TPL-MASTER versions on an identical migration
  // list, so both throwaway clusters must run autovacuum=off and the
  // script must pin both replay sessions to the same planner settings.
  const autovacuumOff = mounted.split('-c autovacuum=off').length - 1;
  const script = read('pmis/tools/checks/migrate-both-ways.sh');
  if (autovacuumOff < 2 || !script.includes('max_parallel_workers_per_gather=0') || !script.includes('jit=off')) {
    problems.push('ARC-05 replay must be deterministic (autovacuum=off on both clusters, max_parallel_workers_per_gather=0 and jit=off in migrate-both-ways.sh)');
  }
  return problems;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const root = join(process.cwd());
  const problems = checkCiGates((p) => readFileSync(join(root, p), 'utf8'));
  if (problems.length) { console.error(problems.join('\n')); process.exit(1); }
  console.log('ci gates ok');
}
