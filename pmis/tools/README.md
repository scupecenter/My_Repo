# Tools

Scripts and small programs that support the project. Each folder or file below has its own header comment or README with the usage.

| Path | What it does |
|---|---|
| [`install/`](install/README.md) | Installer, updater, backups, rollback, health gate, and the checks of the installer. |
| [`data-reset/`](data-reset/) | Reset the project data of a server and keep users, accounts and configuration (see `docs/ops/data-reset.md`). |
| [`capacity-sizer/`](capacity-sizer/README.md) | Infrastructure sizing tool (one HTML page). |
| [`master-import/`](master-import/README.md) | Fill the register templates from the Master workbook; `mapping.csv` is the column mapping. |
| [`workbook-generator/`](workbook-generator/README.md) | Generates the governed Excel workbooks. |
| [`staff-registry/`](staff-registry/) | `check_registry.py` validates the staff registry CSV files in `db/seed/`. |
| [`walkthrough/`](walkthrough/) | `start.sh` and `stop.sh` run a scratch database, the API and the web app for screenshots; `seed.cjs` and `builddb.sh` prepare the data. |
| [`quality/`](quality/README.md) | Code quality review tools: Knip, jscpd, Spectral in CI; SonarQube Community weekly/manual as a temporary in-job server. |
| [`checks/`](checks/) | CI checks: package licenses, migration mirrors, neutral wording of the live docs. Report-only: `merge-batches.mjs` (check batches of the merge queue). |
| [`precommit-scan/`](precommit-scan/) | `quick.sh` scans staged changes for secrets; `scan.sh` runs the full scan set on a worktree. |
| `check-rls.mjs`, `rls-allowlist.txt` | Row-level security coverage guard: every table must have it, or be on the allow list. |
| `check-register-visibility.mjs`, `register-visibility-baseline.json`, `test-check-register-visibility.mjs` | Strict CI guard for the cross-register read-visibility rule: a `register_records` reader without a visible region limit needs a baseline entry with a recorded reason; stale entries fail. |
| `assemble-changelog.mjs` | Prints the changelog fragments, newest first. It never writes `CHANGELOG.md`. |
| `dev-setup.sh` | Developer and cloud-session setup. |
