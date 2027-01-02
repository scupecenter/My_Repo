# CI: what runs and how to reproduce it locally

The workflow is `.github/workflows/ci.yml` at the repository root. It runs on pull requests to `main` and on pushes to `main`. Each job below maps to a set of commands you can run from a checkout.

| Job | Runs | Local reproduction |
|---|---|---|
| `api` | Node 24, PostgreSQL 16 service container. Creates role `pmis_app`, then `npm ci`, typecheck, lint, build, test | See "API" below |
| `web` | Node 24. `npm ci`, typecheck, lint, unit tests, build, Playwright e2e (Chromium) | See "Web" below |
| `contract` | Redocly lint of `contracts/openapi.yaml`, served-route parity, and generated web-client parity | `cd pmis && npx -y @redocly/cli@1 lint contracts/openapi.yaml --config contracts/redocly.yaml && node tools/checks/check-openapi-routes.mjs && node tools/checks/check-openapi-schema-parity.mjs` |
| `architecture-diagrams` | On push to `main`: regenerate merged/full diagrams and the relations-map FK appendix, verify OpenAPI parity, regenerate web API types, and commit only generated changes. On schedule/dispatch: drift gate only. | See `.github/workflows/architecture-diagrams.yml`; generated files are not hand-edited in pull requests. |
| `installer` | `bash -n` and `shellcheck --severity=error` on the installer, update, ClamAV, file backup, database backup and restore scripts (add every new script here). A further step, `bash tools/checks/check-neutral-docs.sh`, fails when a live doc names the country, the customer project, a former platform or a competitor tool (CHANGELOG, migrations, owner-answer logs and `docs/reference` are the record and are not scanned) | `cd pmis && bash -n tools/install/install-ubuntu.sh tools/install/update.sh tools/install/install-clamav.sh tools/install/install-file-backup.sh tools/install/install-db-backup.sh infra/backup/*.sh && shellcheck --severity=error tools/install/install-ubuntu.sh tools/install/update.sh tools/install/install-clamav.sh tools/install/install-file-backup.sh tools/install/install-db-backup.sh infra/backup/*.sh` |
| `installer` | `bash -n` and `shellcheck --severity=error` on the installer, update, ClamAV, file backup, database backup and restore scripts (add every new script here). A further step, `bash tools/check-neutral-docs.sh`, fails when a live doc names the country, the customer project, a former platform or a competitor tool (CHANGELOG, migrations, owner-answer logs and `docs/reference` are the record and are not scanned) | `cd pmis && bash -n tools/install/install-ubuntu.sh tools/install/update.sh tools/install/install-clamav.sh tools/install/install-file-backup.sh tools/install/install-db-backup.sh infra/backup/*.sh && shellcheck --severity=error tools/install/install-ubuntu.sh tools/install/update.sh tools/install/install-clamav.sh tools/install/install-file-backup.sh tools/install/install-db-backup.sh infra/backup/*.sh` |
| `rls-coverage` | `node tools/check-rls.mjs`: fails when a migration adds a table without row-level security and no entry in `tools/rls-allowlist.txt` | `cd pmis && node tools/check-rls.mjs` |

**Security workflow.** A second workflow, `.github/workflows/security.yml`, runs on the same triggers (pull requests to `main`, pushes to `main`). A job fails on findings of severity high or above, except `checkov`, which only reports. Known synthetic test values are allowlisted in `.gitleaks.toml`. One known false positive in old history (a mock password in a branch commit) is ignored by its exact fingerprint in `.gitleaksignore` at the repository root; no path or rule is allowlisted for it.

| Job | Runs | Local reproduction |
|---|---|---|
| `secrets` (gitleaks 8.21.2) | Scans the working tree and the full git history, redacted | `gitleaks detect --source . --no-git --config .gitleaks.toml --redact` and `gitleaks detect --source . --config .gitleaks.toml --redact` from the repository root |
| `sast` (semgrep 1.95.0) | Rules `p/default`, fails on ERROR severity, scans `pmis/apps` | `semgrep scan --config p/default --severity ERROR --error --exclude node_modules --exclude dist pmis/apps` |
| `dependencies` (grype) | Scans `pmis`, fails on high or above. A second step checks the license of every production dependency against an allowlist (`docs/ops/licenses.md`) | `grype dir:pmis --fail-on high` and `bash tools/checks/check-licenses.sh` (after `npm ci --omit=dev` in `apps/api` and `apps/web`) |
| `iac` (checkov 3.2.300) | Dockerfiles and workflows, report only (soft fail) | `checkov -d . --framework dockerfile github_actions --compact --soft-fail` |

Database backup (pgBackRest, Q196): the scripts are `infra/backup/db-*.sh` and `test-db-backup.sh`; the runbook is `infra/RUNBOOK.md` section 8.
The throw-away cluster test is not in CI (it needs root and a real PostgreSQL 16 cluster). Run it by hand on a server:
`sudo bash pmis/infra/backup/test-db-backup.sh`. It creates cluster `pmisbk` on port 55440 and removes it afterwards; it never uses port 5432.

Storage protection (encryption at rest, virus scan, backup of the stored files) is described in `infra/RUNBOOK.md`; the drill record is `infra/restore-drill.md`.

The PostgreSQL passwords in the workflow are CI-only test values for a service container that lives for one job. They are not secrets and must not be reused anywhere else. Real values come from the environment or a vault and are never committed.

## API

The API tests need a PostgreSQL 16 server reachable with a superuser URL and a password for the role `pmis_app`. `test/global-setup.ts` builds one template database (every `prisma/migrations/0*/migration.sql` in order, then `db/sql/app_grants.sql`) and copies it for each throw-away suite database, then runs the suites as `pmis_app`.

```bash
cd pmis/apps/api
export TEST_PG_ADMIN_URL=postgresql://postgres:<superuser-password>@127.0.0.1:5432/postgres
export TEST_PG_APP_PASSWORD=<pmis_app-password>
npm ci
npm run typecheck && npm run lint && npm run build && npm test
```

If `pmis_app` already exists, its password is not changed by the test setup, so `TEST_PG_APP_PASSWORD` must match the existing one.

## Web

```bash
cd pmis/apps/web
npm ci
npm run typecheck && npm run lint && npm test && npm run build
npx playwright install chromium          # or set PW_CHROMIUM_PATH to an existing Chromium
npm run e2e
```

`playwright.config.ts` uses `PW_CHROMIUM_PATH` when it is set, and otherwise falls back to `/opt/pw-browsers/chromium`. CI sets `PW_CHROMIUM_PATH` to the browser that `playwright install` downloads. The e2e suite runs against the in-browser mock layer, so no API or database is needed. Screenshot specs are skipped unless `SHOTS=1` is set. Playwright writes `playwright-report/` and `test-results/` on failure, and CI uploads them as the `playwright-report` artifact.

## Contract and installer

Run the two commands in the table above from the `pmis/` directory. The OpenAPI contract is contract-first source, not a generated file. The generated derivative is `pmis/apps/web/src/api/schema.d.ts`; the main-branch automation regenerates it from the contract after route and parity checks pass.

## Known differences from GitHub's runners

- The API job uses `ubuntu-24.04` with the `postgres:16` service container on `127.0.0.1:5432`. A local PostgreSQL 16 install reproduces this, but CI always starts from an empty server, so the `pmis_app` role is created by the workflow there.
- Local machines may already have `/opt/pw-browsers/chromium`. CI does not, and uses the browser it downloads.
- `npx playwright install --with-deps` needs `sudo` and installs system libraries. Locally, run it only if you do not already have Chromium.
- The CI job timeouts are 30 minutes for `api` and `web`, and 10 minutes for `contract` and `installer`.
