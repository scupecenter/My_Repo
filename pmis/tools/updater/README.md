# On-Prem Pull Updater

A host service **outside the API** (items 118-123). It only ever pulls; nothing
inbound is opened and no vendor connection is accepted.

## How an update runs

1. `check` pulls the manifest from `feedUrl` (HTTPS only) and verifies the
   Ed25519 signature over the canonical manifest, then anti-rollback against
   `currentVersion`. Unsigned, forged or older manifests are refused.
2. `apply` (manual approval of one exact version, or automatically inside the
   maintenance window) downloads the package and verifies size + SHA-256
   against the signed manifest.
3. Compatibility (Node, Postgres, free space), then a **full backup**, then
   expand migrations (additive only), package apply, restart, `/health`
   probe, and only then contract migrations.
4. Any failure after the backup restores the backup, restarts the previous
   version and probes `/health` again (automatic rollback).
5. Every step is appended to the JSONL audit log and reported to the API
   (`updater.available/started/succeeded/failed/rolled_back`) when
   `reportUrl` + `reportToken` are configured. Only the token's SHA-256 hash
   is stored in the system (`updater.report_token_hash`).

Air-gapped sites import **one bundle file** instead (off by default;
`allowAirgappedImport` must be switched on by the customer admin):
`node updater.mjs import bundle.json` (`{"manifest": {...signed...},
"package_base64": "..."}`) or one `.shamupd` tar holding `manifest.json`
plus the artifact it names. The same signature, SHA-256, sequence/channel
anti-rollback checks apply either way.

A downgrade is refused unless the customer admin explicitly sets
`allowDowngradeOverride: true` in the host config (never remotely).

## Install

Activation (host-side, outside the API security boundary — the API never
touches the host): 1) In Administration > Settings > Data > On-prem updater,
set mode/feed/window/signing key and press **Rotate host token** (shown once;
only its SHA-256 hash is stored). 2) On the host, copy
`updater.config.example.json` to `updater.config.json` and fill only the
host-local values: `apiUrl`, `reportToken` (the token from step 1), install
paths and commands for your deployment (backup/expand/apply/restart/health/
contract/restore as argv arrays, no shell). 3) Run `node updater.mjs poll`
under systemd (`sham-updater.service` + timer) or Docker
(`docker-compose.updater.yml`). Every poll claims the screen settings +
approved version from the API (`POST /updater/claim`, host-token proof), so
mode/feed/window/key/approval changes in the screen reach the host with no
manual config edit; a wrong or rotated token refuses the poll. Mode is `off`
by default and nothing is pulled or applied while off; `check_only`
pulls, verifies and reports availability but never applies, even for an
approved version.

Tests: `node --test tools/updater/updater.test.mjs`.

## Staged apply (real host engine)

With `staged: true` (or an `installDir` and no `commands.apply`), the host
service itself does the work — no placeholder commands: verified backup
(`pg_dump` read back with `pg_restore -l`, plus a files snapshot), stage the
signed tar artifact into `releases/<version>` (path traversal refused),
expand/migrate migrations with destructive SQL refused, atomic `current`
symlink switch, restart, `/health` loop (database/migrations must not be
down), then contract migrations. Any failure after the backup restores the
dump and files snapshot and switches back automatically
(`autoRollback: false` is the explicit opt-out). A manifest `sequence` must
strictly increase and its `channel` must match the configured channel.
Nothing inbound is opened: the service only pulls, or imports one file the
customer admin hands it.

## Optional loopback host link + env activation (ported from #4409/#4418)

The screen-to-host link is the claim/report poll above. For an immediate
on-host trigger, `node updater.mjs serve` additionally listens on
**127.0.0.1:8791 only** (non-loopback binds are refused) and requires the
host token (`x-updater-token` or `Authorization: Bearer`, timing-safe
compare): `GET /health`, `GET /status`, and `POST /check`, where `/check`
is exactly one `pollOnce` — the claimed screen mode/approval still decide
whether anything applies. There is deliberately no `/apply` or `/import`
endpoint. Activation values may also come from the host environment
(systemd `EnvironmentFile` / Docker `env_file`) instead of the JSON file:
`UPDATER_API_URL`, `UPDATER_REPORT_TOKEN`, `UPDATER_FEED_URL`,
`UPDATER_MODE`, `UPDATER_CURRENT_VERSION` (empty values never override
the file). In Docker, publish the link loopback-only
(`127.0.0.1:8791:8791`) and switch the command to `serve` only if the
immediate trigger is wanted; the default stays `poll`.
