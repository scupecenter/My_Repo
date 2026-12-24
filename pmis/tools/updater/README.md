# On-prem pull updater host service (999673)

Independent host process outside the API (systemd `sham-updater.service` or
Docker). It pulls a vendor-signed manifest + artifact from
`updater.feed_url` (HTTPS) or imports one air-gapped `.shamupd` file, verifies
Ed25519 against `pmis/tools/install/trusted-update-key.pub` (the one trust
root), SHA-256, anti-rollback (monotonic sequence + strictly greater
version) and Node/PostgreSQL/disk compatibility, backs up database + files,
applies Expand -> Migrate migrations, switches `current`, restarts, requires
`/health`, then runs Contract migrations. Any failure rolls back
automatically and restores the pre-update backup. Every step is appended to
`updater-audit.jsonl`; runs are reported to the API ledger
(`updater_commands` / `updater_runs`) through the token-hash claim/report
doors. Settings live in Settings > Security > Updates (`updater.*` keys,
mode off and air-gapped off by default, backup required by default).

Host env file (`/etc/sham/updater.env`, mode 600): `UPDATER_HOST_TOKEN`
(shown once when rotated in Settings), `UPDATER_ROOT`, `UPDATER_MODE`,
`UPDATER_FEED_URL`, `UPDATER_AIRGAPPED`, `UPDATER_DB_NAME` (+ host/port/user),
`UPDATER_API_URL` (API base, e.g. `http://127.0.0.1:3000/api/v1`; with the host
token set, `serve` polls the command ledger, applies the ledger settings,
executes check/apply/import commands and reports each run back),
or `UPDATER_CONFIG` pointing at a JSON file with the same fields plus
`restartCommand`, `maintenanceWindow`, `dataDirs` and `installed`.

CLI: `updater.mjs status|check|apply|import <bundle.shamupd>|serve`.
Tests: `node --test pmis/tools/updater/updater.test.mjs` (8 acceptance cases).
