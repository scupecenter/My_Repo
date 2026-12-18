# Branch protection for `main` — required owner settings (TEST2-39 A03, TEST2-52 A16)

This file is the repository-side record of the protection `main` must have. Branch protection
itself is a GitHub owner setting: no file in this repository can apply it, so the owner applies
exactly this list in GitHub (Settings → Branches → `main`) and this document is the evidence of
what was asked for. Until the owner applies it, the gates below run and report but do not all
block a merge.

Measured live on 2026-12-18 (GitHub API, `branches/main/protection`): 8 required checks,
`strict=false`, required approving reviews 0, code-owner reviews not required,
`enforce_admins=false`, required signatures off, conversation resolution required,
force-push and branch deletion already forbidden, no rulesets.

## Required status checks (exact names)

Every check below now reports on every pull request to `main` (no `paths:` filter can starve a
required check; TEST2-39). Require all of them:

1. `OpenAPI contract lint`
2. `Installer scripts (syntax and shellcheck)`
3. `API (typecheck, lint, build, tests on PostgreSQL 16)`
4. `Web (typecheck, lint, unit tests, build, Playwright e2e)`
5. `SAST (semgrep)`
6. `Dependencies (grype)`
7. `Secrets (gitleaks)`
8. `IaC (checkov, report only)` — the historical name is kept for now so the required context
   never goes missing; `--soft-fail` was removed (TEST2-40), so it is a real gate despite the
   name. Renaming job and required context together is a later owner action, in one step.
9. `RLS coverage`
10. `Structurizr/C4 model and drift check`
11. `Knip + jscpd + Spectral (shrink-only ratchet gate)`
12. `Tool pin drift gate (images, actions, Semgrep rules)`
13. `ast-grep + hadolint (structural and Dockerfile lint gate)`
14. `Dependency graph (dependency-cruiser + Madge)`
15. `Analyze (actions)`, `Analyze (javascript-typescript)`, `Analyze (python)` — CodeQL, after
    its `continue-on-error` removal lands.

Sequencing warning: adding a required check whose workflow change has not reached a pull
request's branch blocks that pull request (the check never reports there). Apply the list when
the carriers carrying items 9–15 have merged, or restack open carriers onto the new `main`
first; never add a name before its job exists on the branches it will gate.

## Other protection settings

- `strict` (require branches to be up to date before merging): **on**. Without it a carrier
  tested against an old `main` merges untested against the current one.
- Required approving reviews: **1**, with code-owner review required. `CODEOWNERS` currently
  names the single owner for every path; that is a fact of the project, not a setting this
  repository can widen — a second reviewer identity is an owner decision. Until one exists,
  the review requirement records the owner's own approval instead of zero.
- Dismiss stale approvals on new pushes: **on**. Require approval of the most recent push:
  **on** (the last pusher cannot be the only approver).
- `enforce_admins`: **on**, so the rules bind administrators too; an emergency bypass then
  needs an explicit, visible protection change instead of a silent merge.
- Required signed commits: owner decision (needs signing keys on every machine that pushes);
  recorded here as not yet required, not silently assumed.
- Keep: conversation resolution required, force-push forbidden, branch deletion forbidden,
  linear history as the owner prefers.

## Deliberately not per-pull-request required

- SonarQube and OWASP Dependency-Check run weekly, on every push to `main`, on manual dispatch
  and on labelled pull requests. They are post-merge/scheduled gates by design: Sonar re-runs
  both full test suites for coverage and OWASP downloads the NVD feed; requiring either on
  every pull request would duplicate the API/Web jobs and couple merging to an external feed.
  A red run on `main` is a repair item, exactly like a red required check.
- Performance budgets stay warn-first (separate measured topic), so they are not required here.
