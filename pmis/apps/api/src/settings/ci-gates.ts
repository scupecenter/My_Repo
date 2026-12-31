/**
 * RUN-02: main was red and the red jobs were not required, so faults merged.
 * The required set is the owner's eight contexts (BRANCH_PROTECTION.md,
 * owner decision 2026-12-22: no other context without changing that
 * decision); this registry names them plus the first-install gates that must
 * report on every pull request that can break an install, and verifies a
 * protection payload against both. A red gate is a repair item exactly like
 * a red required check.
 */
export const REQUIRED_CONTEXTS = [
  'OpenAPI contract lint',
  'Installer scripts (syntax and shellcheck)',
  'API (typecheck, lint, build, tests on PostgreSQL 16)',
  'SAST (semgrep)',
  'Dependencies (grype)',
  'Web (typecheck, lint, unit tests, build, Playwright e2e)',
  'Secrets (gitleaks)',
  'RLS coverage',
] as const;

export const FIRST_INSTALL_GATES = [
  { job: 'Docker compose stack (build, start, restart)', workflow: 'mounted-docker-migrate.yml', reports_on: 'pull_request+push' },
  { job: 'ARC-05 migrate both ways (fresh vs upgrade)', workflow: 'mounted-docker-migrate.yml', reports_on: 'pull_request+push' },
  { job: 'Regenerate diagrams and fail on drift', workflow: 'architecture-diagrams.yml', reports_on: 'push+schedule' },
  { job: 'Knip + jscpd + Spectral (shrink-only ratchet gate)', workflow: 'quality-tools.yml', reports_on: 'pull_request+push' },
] as const;

export interface GateVerdict {
  required_ok: boolean;
  missing_required: string[];
  extra_required: string[];
  first_install_gates: typeof FIRST_INSTALL_GATES;
  note: string;
}

export function gateVerdict(contexts: string[]): GateVerdict {
  const missing = REQUIRED_CONTEXTS.filter((c) => !contexts.includes(c));
  const extra = contexts.filter((c) => !(REQUIRED_CONTEXTS as readonly string[]).includes(c));
  return {
    required_ok: missing.length === 0 && extra.length === 0,
    missing_required: [...missing],
    extra_required: extra,
    first_install_gates: FIRST_INSTALL_GATES,
    note: 'Required set is the owner eight; first-install gates report on pull requests and a red gate blocks the merge by repair rule, not by a new required context.',
  };
}
