# On-prem pull updater + host service (9703, items 118-123)

Settings > Data > On-prem updater. `updater.mode` (off/check_only/manual_approve/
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

Host link (loser-diff fold, #4409 into this carrier #4417; #4411 is the same
updater already carried here): `POST /settings/updater/host-token` rotates the
host token (shown once, SHA-256 hash stored) and `POST /updater/claim` lets
the host poll claim the screen settings + approved version with that token, so
the screen is the source of truth and the host config carries only `apiUrl`,
`reportToken` and host-local commands. `updater.mjs poll` (systemd/compose)
claims, decides and applies; activation is the host-side step in
`tools/updater/README.md`. `updater_events` rows are delivered to the
Automation intake with the correct jsonb-subject signature and stamped
`processed_at` only on success (guarded `processed_at IS NULL`, never
reprocessed); `updater_events_consume` retries the rest. The Outbox dedupe
key is deterministic (event + run id + payload hash — no timestamp), and the
claim also carries `current_version`, so anti-rollback on the host uses the
screen value, not a stale host file.

Gap-4 loser-diff fold (this carrier #4417 is the sole Support+Updater
carrier; #4409/#4411/#4418 stay open, nothing closed here). Short diff:
#4411 is this updater already carried here (97031), nothing unique left.
From #4409, already folded earlier: host-token rotation (shown once,
SHA-256 stored), `POST /updater/claim` screen-settings claim, channel /
auto_rollback / health_url, sequence anti-rollback, destructive-SQL guard.
Folded now: `check_only` mode end to end (screen option, API enum,
OpenAPI, host `decideMode`/`pollOnce`, mock) — the host pulls, verifies
and reports availability but never applies, even for an approved version,
and approving in `off`/`check_only` is refused 409; negative host test
proves zero host commands run. Not folded, superseded: #4409's database
command queue (check/apply/import rows) — the claim+approve door is the
same link with the screen as source of truth and no second queue to
reconcile; its nested settings shape and `manual`/`auto` mode names are
the same keys under this carrier's names. Host activation (On-Prem step,
also shown on the updater screen): rotate the host token in
Administration > Settings > Data > On-prem updater, put only `apiUrl` +
`reportToken` (+ host-local paths/commands) in `updater.config.json` on
the host, run `updater.mjs poll` under systemd (`sham-updater.timer`) or
Docker (`docker-compose.updater.yml`); every poll claims the screen
settings + approved version, a wrong/rotated token refuses the poll, and
mode `off` (default) pulls and applies nothing.

Optional immediate trigger (ported from duplicate carriers #4409/#4418,
narrowed): `updater.mjs serve` binds loopback only (127.0.0.1:8791,
non-loopback refused), requires the host token, and exposes `/health`,
`/status` and `/check` where `/check` is one claim poll — screen
mode/approval still govern applying; no apply/import bypass exists.
Activation values may come from `UPDATER_API_URL` /
`UPDATER_REPORT_TOKEN` / `UPDATER_FEED_URL` / `UPDATER_MODE` /
`UPDATER_CURRENT_VERSION` environment overrides on the host.
