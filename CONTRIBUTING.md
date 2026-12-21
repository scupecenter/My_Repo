# Contributing

The system lives in `sham/`. The binding rules are in this file and [`sham/docs/adr/0018-delivery-process.md`](sham/docs/adr/0018-delivery-process.md), the owner decisions are in [`sham/docs/spec/owner-answers-2026-11-04.md`](sham/docs/spec/owner-answers-2026-11-04.md), the current state is in [`sham/HANDOVER.md`](sham/HANDOVER.md), and the reason for every change is in [`sham/CHANGELOG.md`](sham/CHANGELOG.md). Read those first. This file only lists what a pull request must do.

## Before you start

- Work on a branch and open a pull request to `main`. Keep it small and focused.
- **Contract first.** An endpoint, a field or an error code is added to `sham/contracts/openapi.yaml` before the code that uses it. Add a line to the Versions list and set the version at the top of the file.
- Use the term **Site Master** only.
- Test data is synthetic. Never commit a secret, a real person's data or a real server address.

## What every pull request carries

1. **CHANGELOG entry in the pull request body.** The Arabic entry (what changed, why, every choice made), the contract version and the migration number go in the body. The maintainer collects them into `sham/CHANGELOG.md` in merge order, so the pull request itself does not edit that file. The whole delivery process is in [`sham/docs/adr/0018-delivery-process.md`](sham/docs/adr/0018-delivery-process.md).
2. **Tests.** New behaviour has tests. Run the commands in [`sham/infra/README.md`](sham/infra/README.md) for the API and the web app.
3. **Migrations.** Migrations are additive and numbered in order (`sham/apps/api/prisma/migrations/NNNN_name`). The number is unique across `main` and every open pull request. A file in `sham/db/sql` that mirrors a migration has the same number and name as the migration (from 1291; older mirrors keep their numbers, mostly one less) and is identical to it, byte for byte. `sham/tools/checks/check-mirrors.sh` checks this in CI.
4. **New table.** A new table also gets its data-reset steps: a decision in `data_reset_plan`, the grants of `sham_reset_owner`, and a row in `sham/docs/ops/data-reset.md`. A migration never rebuilds an accumulating SQL function (`dashboard_settings_catalogue`, `data_reset_parts`, `data_reset_register_part`) from an old body: it patches the stored text, or it carries every part added by earlier migrations.
5. **Permissions.** Permissions come from the responsibility matrix, never from code. A new register gets its matrix rows. A pull request does not widen a permission, a role, a grant or a default value unless that is its stated purpose.
6. **Whole coverage.** A feature covers every register and screen where it belongs, and has its Settings. The pull request lists each place covered and any place left out, with the reason.
7. **Both languages.** New text has keys in `en.json` and `ar.json`.
8. **Contract and types.** `npm run gen:api` (in `sham/apps/web`) leaves no change in `src/api/schema.d.ts`.
9. **Changing a SQL function.** Patch the stored text of the function with a marker, never rebuild it from an old body. See [`sham/db/README.md`](sham/db/README.md).
10. **Dependencies.** A new package needs a license on the allowlist and a refreshed `sham/THIRD_PARTY_NOTICES.md` ([`sham/docs/ops/licenses.md`](sham/docs/ops/licenses.md)).

## Deploy and recovery

Updating a server and recovering from a failed migration are in [`sham/docs/ops/deploy-and-migrations.md`](sham/docs/ops/deploy-and-migrations.md). Nobody deploys without the owner's permission.

## CI

GitHub branch protection on `main` requires nine status checks: OpenAPI contract lint, Installer scripts, API, Web, SAST, Dependencies, IaC (report only), Secrets, and RLS coverage.

The [CI workflow](.github/workflows/ci.yml) also runs a Changed areas job. Changed areas decides whether the API and Web jobs are needed for a pull request; GitHub counts a skipped job as passing for its required check. RLS coverage is one of the nine required status checks in branch protection. See [`sham/infra/README.md`](sham/infra/README.md) for local commands.

## Reporting a problem

Bugs and feature requests use the issue templates. A security problem does not go in an issue: see [`SECURITY.md`](SECURITY.md).
