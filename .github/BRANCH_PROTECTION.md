# Branch protection for `main` — required owner settings (TEST2-39 A03, TEST2-52 A16)

This file is the repository-side record of the protection `main` must have. Branch protection
itself is a GitHub owner setting: no file in this repository can apply it, so the owner applies
exactly this list in GitHub (Settings → Branches → `main`) and this document is the evidence of
what was asked for and what is already applied.

Measured live on 2026-12-18 (GitHub API, `branches/main/protection`), after the change below:
9 required checks, `strict=false`, required approving reviews 0, code-owner reviews not
required, `enforce_admins=false`, required signatures off, conversation resolution required,
force-push and branch deletion forbidden, no rulesets.

## Required status checks (exact names)

Applied and required now (items 1–9). Every one reports on every pull request to `main`:
no `paths:` filter can starve it, and each was measured reporting on a merged carrier
(#3939 head, all success, 2026-12-18) before it was required.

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
9. `RLS coverage` — required on 2026-12-18 (TEST2-12). The job runs the RLS table gate and
   the database-grants gate (`check-rls.mjs`, `check-db-grants.mjs` and its test) in one
   context, so requiring it makes grants and RLS mandatory together. It lives in `ci.yml`
   with no paths filter and no job condition, so it reports on every pull request to `main`.

Not yet required, each with its exact blocker. Adding any of these today would hang pull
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
    `codeql.yml` is on `main` and reports on every pull request, but the job still carries
    `continue-on-error: true`, and carriers based before 2026-12-08 do not carry the file at
    all. Sequence: remove `continue-on-error` in a carrier that carries `codeql.yml`
    (after #4060 is restacked onto current `main` it will), let it merge, then require the
    three contexts once open carriers have been restacked past 2026-12-08.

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
- `enforce_admins`: **on, once the required checks are green on `main` itself**. Today
  required contexts have been measured red on a `main` push while green on the merged
  carrier's head; binding admins now would remove the owner's ability to merge a repair
  carrier past a red context that the repair itself fixes. Turn it on in the same action as
  items 10–14, when the full required list reports green on `main`.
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
- Mobile Android/iOS builds are dispatch/push builds for the in-system App Marketplace, not
  pull-request gates.
