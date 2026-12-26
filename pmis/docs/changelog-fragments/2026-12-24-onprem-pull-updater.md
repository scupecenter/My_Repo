# On-Prem Pull Updater (items 118-123, migration 97031)

- Host service outside the API (`tools/updater`, systemd + Docker overlay):
  pulls a signed manifest/package from `updater.feed_url` (HTTPS only) or
  imports one air-gapped bundle file; Ed25519 + SHA-256 verification,
  anti-rollback, Node/Postgres/space compatibility, full backup first,
  expand -> health -> contract migrations, automatic rollback on failure,
  JSONL audit log.
- Settings-engine keys `updater.mode` (off by default), `feed_url`,
  `maintenance_window`, `require_backup`, `allow_airgapped_import`,
  `signing_public_key`, `current_version`, `approved_version`,
  `report_token_hash`; Administration > Settings > Data > On-prem updater.
- `updater_runs` + `updater_events` Outbox (Automation Tower intake, no
  private cron): `updater.available/started/succeeded/failed/rolled_back`.
- API: `GET/PUT /settings/updater`, `POST /settings/updater/approve`,
  `POST /settings/updater/import`, `POST /updater/report` (token hash).
- Host link folded from #4409: host-token rotation (shown once) + host claim of screen settings/approval; `updater.mjs poll`; Outbox `processed_at` consumer.

- Host link ported from duplicate carriers #4409/#4418 into sole carrier #4417: loopback-only token-guarded `serve` (`/health`, `/status`, `/check` = pollOnce, no apply bypass) plus `UPDATER_*` env activation overrides; see tools/updater/README.md.
