# On-prem pull updater + host service (999673, items 118-129 carrier 1)

Settings > Security > Updates. `updater.mode` (off/check_only/manual/auto,
off by default), `updater.feed_url` (HTTPS), `updater.maintenance_window`,
`updater.require_backup` (on), `updater.airgapped` (off), `updater.channel`,
`updater.auto_rollback` (on), `updater.health_url` — all declared in the
settings registry and written through the one settings-engine door.

The independent host service (`pmis/tools/updater`, systemd/Docker, outside
the API) pulls manifest + signature + artifact or imports one air-gapped
`.shamupd` file; verifies Ed25519 (embedded vendor key, shared with
`verify-update-package.sh` from #4067's trust work) + SHA-256 +
anti-rollback; checks Node/PostgreSQL/disk; backs up database + files;
applies Expand -> Migrate, switches `current`, restarts, requires `/health`,
then Contract; on failure it rolls back and restores the backup. Audit is
append-only JSONL on the host plus the `updater_commands`/`updater_runs`
ledger and automation events. No cron: commands queue in the database and
the host claims them with its token-hash door.
