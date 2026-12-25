# Branch protection for `main` — required owner settings (TEST2-39 A03, TEST2-52 A16)

This file is the repository-side record of the protection `main` must have. Branch protection
itself is a GitHub owner setting: no file in this repository can apply it, so the owner applies
exactly this list in GitHub (Settings → Branches → `main`) and this document is the evidence of
what was asked for and what is already applied.

Measured live on 2026-12-25 15:22 EET (GitHub API, `branches/main/protection`, `main` head
`8e8657803abfc5ce8228f61c63793c787353c52a`): exactly the 8 required checks listed below
(owner decision 2026-12-22: pull requests run only the 8 required checks; every other
check runs on push to `main` and nightly, never on a pull request), `strict=false`,
required approving reviews 0, code-owner reviews not required, dismiss stale approvals
on (preparatory while the count is 0), `enforce_admins=false` as measured live on
2026-12-25. Activation (items 15/28, carrier #4428) happens only after `main` is proven
green (0 failure, 0 pending), followed by protection read-back and direct-push refusal
proof; the head measured here has 19 check runs reported so far = 8 success, 3 failure
(Structurizr/C4 model and drift check; Knip + jscpd + Spectral (shrink-only ratchet
gate); Merge gate (exact-head, ancestors, migrations, hot files)), 2 skipped and
6 pending (2 in progress, 4 queued), so `main` is red, the activation condition is not
met yet, and the setting was deliberately not flipped. This document records the
measurement, it does not change the setting. Required signatures off, conversation
resolution required, force-push and branch deletion forbidden, no rulesets. Ledger
total is 173 with 0 dropped (Master decisions 588-591); #4449 renumbered to migration
999996 and #4452 renumbered to migration 999997; #3103 is closed and not merged. The
last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on
2026-12-25, 368408507 bytes, 9534 refs, `main` snapshot `65ffa1652afa`,
https://drive.google.com/file/d/1faDyATU02TWaocWS5kjk7PagwqRzRfvI/view?usp=drivesdk.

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

Not required on pull requests by owner decision 2026-12-22 — the 8 checks above are the
complete required set, and no other context may be added without changing that decision.
The following run on push to `main` (some only when their `paths:` match), nightly, and on
manual dispatch in their own workflows, never on a pull request, so requiring any of them
would hang pull requests whose branch cannot report it (a required check that never
reports blocks forever):

- `Structurizr/C4 model and drift check`, `Knip + jscpd + Spectral (shrink-only ratchet
  gate)`, `Tool pin drift gate (images, actions, Semgrep rules)` and
  `ast-grep + hadolint (structural and Dockerfile lint gate)` (`quality-tools.yml`, every
  push to `main`).
- `Dependency graph (dependency-cruiser + Madge)` (`dependency-graph.yml`, push to `main`
  only when `pmis/apps/**`, `pmis/tools/depgraph/**` or the workflow itself changes).
- `Analyze (actions)`, `Analyze (javascript-typescript)`, `Analyze (python)` — CodeQL
  (`codeql.yml`, every push to `main`).
- IaC (checkov), OWASP Dependency-Check (`security-extended.yml`, push to `main` only
  when a package manifest/lockfile, a Dockerfile or a workflow changes), SonarQube,
  Merge gate and Performance budgets.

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
- `enforce_admins`: **intended on since 2026-12-18 (TEST2-52), but measured live
  `false` on 2026-12-23 and again on 2026-12-25** (GitHub API,
  `branches/main/protection`). Activation (items 15/28) is a one-time narrow step taken
  only after `main` is proven green (0 failure, 0 pending), never before; the open
  carrier #4428 documents that activation. The recorded intent: binding admins does not
  hang the merging flow that already merges only on full green, and it removes the admin
  bypass for direct pushes and for merging past a red or missing required context or an
  unresolved conversation. Until it is activated on a proven-green `main`, that bypass
  exists; this document only records the measurement. If a required context breaks on
  `main` for an external reason and blocks a repair merge, the owner can lift it for
  that merge and re-apply it immediately after; that exception is recorded here so it is
  explicit.
- Required signed commits: owner decision (needs signing keys on every machine that pushes);
  recorded here as not yet required, not silently assumed.
- Keep: conversation resolution required, force-push forbidden, branch deletion forbidden,
  linear history as the owner prefers.

## Deliberately not per-pull-request required

- SonarQube runs after CI completes on `main`, nightly and on manual dispatch; OWASP
  Dependency-Check runs on push to `main` when a package manifest/lockfile, a Dockerfile
  or a workflow changes, nightly and on manual dispatch (owner decision 2026-12-22; no
  longer on labelled pull requests).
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
  after it; ordinary web changes do not queue a native build on a pull request. On push
  to `main` (and `build/siteconnect-foundation`) they run when the workflow itself,
  `pmis/apps/web/**` or `pmis/apps/connectmobile/**` changes. The paths filter is
  exactly why these contexts must not be made required (a path-skipped required check
  never reports).
- `Regenerate diagrams and fail on drift` (architecture-diagrams) is likewise not a
  required check: it does not run on pull requests at all. It runs on every push to
  `main` (no paths filter), nightly and on manual dispatch. On a `main` push it
  regenerates the diagrams and lands them through an auto-merge pull request on
  `automation/architecture-diagrams` — never a direct push to `main`, so
  `enforce_admins=true` cannot break it (`.github/scripts/commit-generated.sh`). Because
  a pull request created with the workflow `GITHUB_TOKEN` triggers no `pull_request`
  workflows, the script dispatches `ci.yml` and `security.yml` on the automation branch
  so the 8 required checks report on the bot head and auto-merge can complete.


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

## Activating `enforce_admins` (one-time, ready to run)

Run this exactly once, and only when every precondition holds. The diagram bot no
longer depends on a direct push (see above), so activation needs no bypass and must
not be paired with any change to the 8 required checks or to `strict`.

Preconditions, verified live in this order:

1. `main` is green on its exact head: every check run on that commit is completed
   with 0 failures and 0 queued/in-progress (skipped/neutral are not failures).
   A red or still-running `main` means stop — repair first, activate after.
2. The diagram-bot pull-request path is on `main`
   (`.github/scripts/commit-generated.sh` pushes only
   `automation/architecture-diagrams` and dispatches `ci.yml` + `security.yml`),
   so the first post-activation merge still lands its regenerated diagrams.
3. Current protection read back first: `enforce_admins=false`, `strict=false`,
   exactly the 8 required contexts above. Anything else means stop and reconcile
   before touching the setting.

Activation is the ready-made narrow command
`.github/scripts/enforce-admins.py` (mocked unit tests in
`.github/scripts/enforce-admins.test.py`, run on every pull request by the
installer job). It re-verifies every precondition above live and refuses to
write anything while `main` is red, still running, moved, or protected
differently from the recorded state. Dry-run first (precondition reads only,
writes nothing), then activate exactly once with the direct-push rejection
proof:

```
GH_TOKEN=<admin token> python3 .github/scripts/enforce-admins.py --dry-run
GH_TOKEN=<admin token> python3 .github/scripts/enforce-admins.py \
    --prove-direct-push-rejected
```

Its single write is the narrow endpoint
`POST /repos/scupecenter/My_Repo/branches/main/protection/enforce_admins`,
which changes that setting alone. It then reads protection back
(`GET /repos/scupecenter/My_Repo/branches/main/protection`) and requires
`enforce_admins.enabled=true` with `strict=false`, the same 8 required
contexts, and every other captured setting unchanged. The proof then attempts
one direct ref update of a throwaway empty commit to `main` as the admin
account and requires GitHub to reject it (HTTP 422) with the `main` head SHA
unchanged afterwards. If the push is not rejected, or any write answers
403/429, the command stops loudly: alert the owner at once — do not retry, do
not force anything, and do not merge past the finding. Record the activation
date, the green `main` SHA it was activated on, and the rejection proof in
this file in the same change that updates the measurement paragraph at the top.
