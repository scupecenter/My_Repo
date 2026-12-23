# Branch protection for `main` — required owner settings (TEST2-39 A03, TEST2-52 A16)

This file is the repository-side record of the protection `main` must have. Branch protection
itself is a GitHub owner setting: no file in this repository can apply it, so the owner applies
exactly this list in GitHub (Settings → Branches → `main`) and this document is the evidence of
what was asked for and what is already applied.

Measured live on 2026-12-18 (GitHub API, `branches/main/protection`), after the changes below:
8 required checks (owner decision 2026-12-22: pull requests run only the
8 required checks; every other check runs on push to `main` and nightly, never on a pull
request), `strict=false`, required approving reviews 0, code-owner reviews not
required, dismiss stale approvals on (preparatory while the count is 0), `enforce_admins=true`
(applied 2026-12-18 once the nine required contexts were measured green on `main` itself and
the last ten merges were all green on them), required signatures off, conversation resolution
required, force-push and branch deletion forbidden, no rulesets.

## Required status checks (exact names)

Applied and required now (items 1–8). Every one reports on every pull request to `main`:
no `paths:` filter can starve it, and each was measured reporting on a merged carrier
(#3939 head, all success, 2026-12-18) before it was required.

1. `OpenAPI contract lint`
2. `Installer scripts (syntax and shellcheck)`
3. `API (typecheck, lint, build, tests on PostgreSQL 16)`
4. `Web (typecheck, lint, unit tests, build, Playwright e2e)`
5. `SAST (semgrep)`
6. `Dependencies (grype)`
7. `Secrets (gitleaks)`
8. `RLS coverage` — required on 2026-12-18 (TEST2-12). The job runs the RLS table gate and
   the database-grants gate (`check-rls.mjs`, `check-db-grants.mjs` and its test) in one
   context, so requiring it makes grants and RLS mandatory together. It lives in `ci.yml`
   with no paths filter and no job condition, so it reports on every pull request to `main`.

Not required on pull requests by owner decision 2026-12-22: items 10–16 and IaC
(checkov), SonarQube, OWASP Dependency-Check, Merge gate and Performance budgets run on
push to `main` and nightly in their own workflows. Historical blockers recorded below. Adding any of these today would hang pull
requests whose branch cannot report it (a required check that never reports blocks forever),
which is worse than the gate being advisory for one more merge cycle:

10. `Structurizr/C4 model and drift check`
11. `Knip + jscpd + Spectral (shrink-only ratchet gate)`
12. `Tool pin drift gate (images, actions, Semgrep rules)`
13. `Dependency graph (dependency-cruiser + Madge)`

    Items 10–13: on `main` today their workflows still carry `branches: [main]` and `paths:`
    filters, so a pull request that touches none of the listed paths never reports them.
    This carrier (#4060) removes those filters. Require 10–13 in the same owner action that
    follows #4060 merging, after one pull request on the new `main` has reported all four.
14. `ast-grep + hadolint (structural and Dockerfile lint gate)` — the job exists only on
    #4060; it does not exist on `main` yet. Require it with items 10–13 after #4060 merges.
15. `Analyze (actions)`, `Analyze (javascript-typescript)`, `Analyze (python)` — CodeQL.
    `continue-on-error: true` was removed from the Analyze job on this carrier (#4060) on
    2026-12-18 (TEST2-39): this carrier's old base predates `codeql.yml`, so the file was
    added here byte-identical to `main` except the removed line and its header comment.
    Restack note: merging current `main` into this branch conflicts add/add on
    `.github/workflows/codeql.yml`; resolve by keeping this carrier's version (no
    `continue-on-error`). The three contexts are still not required yet: carriers based
    before 2026-12-08 do not carry the file at all (measured 2026-12-18: #430 and #452
    heads have no Analyze check-runs and no `codeql.yml` in tree), so requiring them today
    would hang those pull requests forever. Require the three contexts after this carrier
    merges and open carriers have been restacked past 2026-12-08.
16. `Changed areas` — a detection job, not a gate, and absent from older `ci.yml` versions
    (measured 2026-12-18: no such check-run on the #452 head), so it is not required.
    `Performance budgets (warn-first)` stays warn-first by design (see below) and is
    likewise absent from older `ci.yml` versions.

## Other protection settings

- `strict` (require branches to be up to date before merging): **on, after the merge queue
  can absorb it**. Today most open carriers are behind `main`; turning strict on now forces
  an update-branch plus a full CI re-run before every single merge and serialises merging
  behind that cycle. The merge owner already restacks sequentially; strict becomes safe
  when a merge queue (or equivalent) re-tests the exact merge result. Recorded here so the
  decision is explicit, not forgotten.
- Required approving reviews: **1 with code-owner review, once a second reviewer identity
  exists**. Today `CODEOWNERS` names the single owner and every pull request is authored by
  that same account, and GitHub does not let an author approve their own pull request, so
  requiring one approval now would hang every merge with nobody able to satisfy it. Until a
  second identity exists the count stays 0 by necessity, not by preference. When it exists:
  1 approval, code-owner review required, dismiss stale approvals on, approval of the most
  recent push on.
- `enforce_admins`: **on since 2026-12-18 (TEST2-52)**. Applied after measuring the nine
  required contexts green on `main` itself (7 success, API/Web completing, 0 failure at
  measurement) and the last ten merges all green on the required contexts with 0 reviews,
  so binding admins does not hang the merging flow that already merges only on full green;
  it removes the admin bypass for direct pushes and for merging past a red or missing
  required context or an unresolved conversation. If a required context breaks on `main`
  for an external reason and blocks a repair merge, the owner can lift it for that merge
  and re-apply it immediately after; that exception is recorded here so it is explicit.
- Required signed commits: owner decision (needs signing keys on every machine that pushes);
  recorded here as not yet required, not silently assumed.
- Keep: conversation resolution required, force-push forbidden, branch deletion forbidden,
  linear history as the owner prefers.

## Deliberately not per-pull-request required

- SonarQube and OWASP Dependency-Check run nightly, on manual dispatch and after CI
  completes on `main` (owner decision 2026-12-22; no longer on labelled pull requests).
  They are post-merge/scheduled gates by design: OWASP downloads the NVD feed, and
  SonarQube measures coverage from the per-commit lcov artifacts the CI API/Web jobs
  upload on `main` (2026-12-23; it re-runs both suites only when no artifact or cache
  entry exists for that exact commit). Requiring either on every pull request would
  duplicate the API/Web jobs and couple merging to an external feed. A red run on
  `main` is a repair item, exactly like a red required check.
- Performance budgets stay warn-first (separate measured topic), so they are not required here.
- Mobile Android/iOS builds are dispatch/push builds for the in-system App Marketplace and
  are not required checks. They do run on pull requests that touch the native shell
  (`pmis/apps/web/ios/**` / `pmis/apps/web/android/**`), the Capacitor config, the web
  package manifests or `pmis/apps/connectmobile/**` (no base-branch filter, so stacked
  carriers are covered), so a native-breaking change is proven before merge instead of
  after it; ordinary web changes do not queue a native build, and the paths filter is
  exactly why these contexts must not be made required (a path-skipped required check
  never reports).
- `Regenerate diagrams and fail on drift` (architecture-diagrams) is likewise not a
  required check while it keeps its `paths:` filter; it runs on every push to `main`
  and on pull requests touching architecture inputs, with no base-branch filter so
  stacked carriers get the same drift gate as main-based ones.


## Merge batches and superseded runs (2026-12-22)

The 8 required checks are unchanged. `ci.yml` and `security.yml` also trigger
on `merge_group` (`checks_requested`), so a GitHub merge queue can be enabled
without a workflow change; until then merges run in batches: the merge owner
takes carriers that are green 8/8 on their exact head, merges them serially,
and only the next carrier in the batch is updated over the new `main`.
Superseded workflow runs (an older pull-request head, merge-queue group, or
main head) cancel automatically; the newest head always runs the full 8
required checks, so cancellation never hides a failure on the head that
merges.
Closing a pull request (merged or not) also cancels its still-queued or
in-progress `pull_request` runs (`cancel-closed-pr.yml`, 2026-12-23); a merge
gets its own push-to-main runs, and no open pull request is affected.
