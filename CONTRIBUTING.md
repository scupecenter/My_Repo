# Contributing

The system lives in `pmis/`. The binding rules are in this file and [`pmis/docs/adr/0018-delivery-process.md`](pmis/docs/adr/0018-delivery-process.md), the owner decisions are in [`pmis/docs/spec/owner-answers-2026-11-04.md`](pmis/docs/spec/owner-answers-2026-11-04.md), the current state is in [`pmis/HANDOVER.md`](pmis/HANDOVER.md), and the reason for every change is in [`pmis/CHANGELOG.md`](pmis/CHANGELOG.md). Read those first. This file only lists what a pull request must do.

## Before you start

- Work on a branch and open a pull request to `main`. Keep it small and focused.
- **Contract first.** An endpoint, a field or an error code is added to `pmis/contracts/openapi.yaml` before the code that uses it. Add a line to the Versions list and set the version at the top of the file.
- Use the term **Site Master** only.
- Test data is synthetic. Never commit a secret, a real person's data or a real server address.

## What every pull request carries

1. **CHANGELOG entry in the pull request body.** The Arabic entry (what changed, why, every choice made), the contract version and the migration number go in the body. The maintainer collects them into `pmis/CHANGELOG.md` in merge order, so the pull request itself does not edit that file. The whole delivery process is in [`pmis/docs/adr/0018-delivery-process.md`](pmis/docs/adr/0018-delivery-process.md).
2. **Tests.** New behaviour has tests. Run the commands in [`pmis/infra/README.md`](pmis/infra/README.md) for the API and the web app.
3. **Migrations.** Migrations are additive and numbered in order (`pmis/apps/api/prisma/migrations/NNNN_name`). The number is unique across `main` and every open pull request. A file in `pmis/db/sql` that mirrors a migration has the same number and name as the migration (from 1291; older mirrors keep their numbers, mostly one less) and is identical to it, byte for byte. `pmis/tools/checks/check-mirrors.sh` checks this in CI.
4. **New table.** A new table also gets its data-reset steps: a decision in `data_reset_plan`, the grants of `sham_reset_owner`, and a row in `pmis/docs/ops/data-reset.md`. A migration never rebuilds an accumulating SQL function (`dashboard_settings_catalogue`, `data_reset_parts`, `data_reset_register_part`) from an old body: it patches the stored text, or it carries every part added by earlier migrations.
5. **Permissions.** Permissions come from the responsibility matrix, never from code. A new register gets its matrix rows. A pull request does not widen a permission, a role, a grant or a default value unless that is its stated purpose.
6. **Whole coverage.** A feature covers every register and screen where it belongs, and has its Settings. The pull request lists each place covered and any place left out, with the reason.
7. **Both languages.** New text has keys in `en.json` and `ar.json`.
8. **Contract and types.** `npm run gen:api` (in `pmis/apps/web`) leaves no change in `src/api/schema.d.ts`.
9. **Changing a SQL function.** Patch the stored text of the function with a marker, never rebuild it from an old body. See [`pmis/db/README.md`](pmis/db/README.md).
10. **Dependencies.** A new package needs a license on the allowlist and a refreshed `pmis/THIRD_PARTY_NOTICES.md` ([`pmis/docs/ops/licenses.md`](pmis/docs/ops/licenses.md)).

## Deploy and recovery

Updating a server and recovering from a failed migration are in [`pmis/docs/ops/deploy-and-migrations.md`](pmis/docs/ops/deploy-and-migrations.md). Nobody deploys without the owner's permission.

## CI

GitHub branch protection on `main` requires exactly eight status checks (measured live on 2026-12-25): `OpenAPI contract lint`, `Installer scripts (syntax and shellcheck)`, `API (typecheck, lint, build, tests on PostgreSQL 16)`, `Web (typecheck, lint, unit tests, build, Playwright e2e)`, `SAST (semgrep)`, `Dependencies (grype)`, `Secrets (gitleaks)` and `RLS coverage`. IaC (checkov) is report only and is not a required check; the other quality and security gates run on pushes to `main` and nightly, as recorded in [`.github/BRANCH_PROTECTION.md`](.github/BRANCH_PROTECTION.md). Current `main` is `79504871c8c3` (descriptive-files refresh `b2f253419f38` on top of `69ec9ff328cd`, followed by neutral issue-tracker wording in `pmis/HANDOVER.md`) after merges #4441, #4405 (2026-12-25 12:47:49 EET) and #4303 (2026-12-25 14:12:53 EET); the agreed ledger total is 173 with 0 dropped (Master decisions 588-591), items 162-169 are carried by open #4444-#4452 (gap items 164-169 implemented and uploaded, unmerged; audit PASS confirmed 0/5 for items 157-161), migration numbers 999993/999994 stay with #2836, #4449 renumbered to 999996 (head `4cf1adb1cdc7`, open and unmerged) and #4452 renumbered to 999997 (head `92585241fb3f`, open and unmerged), open heads #4440 `196de9f50fe1`, #4439 `ad396c6c5394` and #4417 `0f7e6038d0f7`, #3103 is closed and not merged, items explicitly declared DEFERRED remain deferred to their stage, `main` is red on 2 failed (Knip + jscpd + Spectral (shrink-only ratchet gate) and Structurizr/C4 model and drift check), 2 success, 2 skipped and 13 pending head checks reported so far (2026-12-25 15:13 EET) with repair carrier #4453 open, and `enforce_admins=false` until `main` is proven green (0 failure, 0 pending), when #4428 activates it with read-back; #3497 merges absolutely last. The last complete Drive code copy is `My_Repo-2026-12-25-14-14.tar.gz`, uploaded on 2026-12-25 at 14:14 EET, 368408507 bytes, 9534 refs, `main` snapshot `65ffa1652afa`, https://drive.google.com/file/d/1faDyATU02TWaocWS5kjk7PagwqRzRfvI/view?usp=drivesdk.

The [CI workflow](.github/workflows/ci.yml) also runs a Changed areas job. Changed areas decides whether the API and Web jobs are needed for a pull request; GitHub counts a skipped job as passing for its required check. RLS coverage is one of the eight required status checks in branch protection. See [`pmis/infra/README.md`](pmis/infra/README.md) for local commands.

## Reporting a problem

Bugs and feature requests use the issue templates. A security problem does not go in an issue: see [`SECURITY.md`](SECURITY.md).
