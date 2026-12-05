# Integration switches (AUTO-ACT, migration 8030)

Scope: an admin switch for each server integration. Nothing is activated on a server by this change.

- Setting `integrations.switches` = `{"smtp": true, "web_push": true, "jobs": true}`. Guarded key (only `admin_set_integration_switches` writes it).
- Meaning: `true` = allowed. The server environment (`SMTP_HOST`, `VAPID_*`, `JOBS_ENABLED`) still decides whether the integration runs. `false` = held, even when the server is configured.
- Default: all `true`, so no existing installation changes behaviour. (Deliberate: "off by default" would stop the jobs and mail on every running installation. An admin who wants a hold sets it.)
- What a hold does: mail drain claims nothing (queued mail waits, nothing is deleted); the push sender sends nothing and new subscriptions are refused with 409; the daily job and the hourly notification step return without running. A switch that cannot be read counts as on.
- Read: `integration_switch_allowed(key)` (no actor needed, 30 s cache in the API process). Write: `admin_set_integration_switches` (System Admin or all-regions `settings` delegate, reason, If-Match, audit `integration_switches_update`).
- API: `GET/PUT /settings/integration-switches`. UI: card in Settings > Logs > Schedules.
- No new permission key, role, table or RLS change.
