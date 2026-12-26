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

GitHub branch protection on `main` requires exactly eight status checks (measured live on 2026-12-25): `OpenAPI contract lint`, `Installer scripts (syntax and shellcheck)`, `API (typecheck, lint, build, tests on PostgreSQL 16)`, `Web (typecheck, lint, unit tests, build, Playwright e2e)`, `SAST (semgrep)`, `Dependencies (grype)`, `Secrets (gitleaks)` and `RLS coverage`. IaC (checkov) is report only and is not a required check; the other quality and security gates run on pushes to `main` and nightly, as recorded in [`.github/BRANCH_PROTECTION.md`](.github/BRANCH_PROTECTION.md). **Current state (2026-12-26 02:00 EET):** `main` is `ec45bf60f835` before this descriptive-files refresh. The product name is Sham ALM — Asset Lifecycle Management (ALM); the repository description and topics already carry ALM. The ledger total is 186 = executed and uploaded 186 + remaining Coding 0, with 0 dropped and nothing deferred or awaiting a decision (Master decision 613, read back difference/duplication/loss 0/0/0). The intended open carriers for the newest scope are 11 only: 8 O&M (#4464, #4466, #4481, #4472, #4463, #4462, #4482, #4476), 1 ALM rename (#4483) and 2 Programs (#4487 core/security, #4484 dashboard/Portfolio/escalation); all are open, unmerged and blocked awaiting exact-head checks — uploaded is not merged, green or operationally accepted. Duplicate carriers were folded into these survivors and closed with zero-loss proof, including Programs duplicate #4486 folded into #4487. The dynamic O&M positions and `om.*` settings keys are implemented in code inside #4466 and #4463, not documentation only. Wave 1 merges include #4442, #4456 and #4455; #4417 remains open. `main` is not proven green: at this read its 13 head checks are 4 success, 3 failure (Merge gate (exact-head, ancestors, migrations, hot files), Structurizr/C4 model and drift check, Knip + jscpd + Spectral (shrink-only ratchet gate)), 4 pending and 2 skipped. Branch protection measured live: exactly the 8 required checks, `strict=false`, `enforce_admins=false`; #4428 activates `enforce_admins` only after `main` is proven 0 failure and 0 pending, with read-back and direct-push refusal proof; #3497 merges absolutely last. The canonical Master record remains the source of truth for item ownership and status.

The [CI workflow](.github/workflows/ci.yml) also runs a Changed areas job. Changed areas decides whether the API and Web jobs are needed for a pull request; GitHub counts a skipped job as passing for its required check. RLS coverage is one of the eight required status checks in branch protection. See [`pmis/infra/README.md`](pmis/infra/README.md) for local commands.

## Reporting a problem

Bugs and feature requests use the issue templates. A security problem does not go in an issue: see [`SECURITY.md`](SECURITY.md).
