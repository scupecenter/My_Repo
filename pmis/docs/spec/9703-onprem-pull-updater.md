# On-prem pull updater + host service (9703, items 118-123)

Settings > Data > On-prem updater. `updater.mode` (off/manual_approve/
auto_in_window, off by default), `updater.feed_url` (HTTPS),
`updater.maintenance_window`, `updater.require_backup` (on),
`updater.allow_airgapped_import` (off by default), `updater.channel`
(stable), `updater.auto_rollback` (on), `updater.health_url`,
`updater.signing_public_key`, `updater.current_version`,
`updater.approved_version`, `updater.report_token_hash` (hash only) — all
declared in the settings registry and written through the one
settings-engine door with reason, step-up and audit. System Admin only.

The independent host service (`pmis/tools/updater`, systemd unit+timer or
Docker, outside the API) only ever pulls: a signed manifest + package from
the feed, or one air-gapped bundle file (JSON or `.shamupd` tar) the
customer admin imports. Nothing inbound is opened and no vendor connection
is accepted. It verifies the Ed25519 signature over the canonical manifest,
the package SHA-256 and size, anti-rollback (strictly greater version,
strictly increasing sequence, matching channel), and Node/PostgreSQL/disk
compatibility before anything changes. The staged engine then takes a
verified backup (pg_dump read back with pg_restore, plus a files snapshot),
stages the artifact into `releases/<version>`, runs expand/migrate
migrations with destructive SQL refused, switches `current` atomically,
restarts, requires `/health`, and only then runs contract migrations. Any
failure after the backup restores the dump and snapshot automatically.
Every step is appended to the host audit JSONL and reported to the API
(`updater.available/started/succeeded/failed/rolled_back` through the
updater_events Outbox and the Automation Tower intake; no private cron).
The host report door accepts only the token whose SHA-256 hash is stored,
under the `updater_report` job context; a bare no-actor database call is
refused. Acceptance: 8 cases in `pmis/tools/updater/updater.test.mjs`.
