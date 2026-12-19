# Jira tracker sync: issue-type/status mapping + scheduled sync tick

Migration 9625, contract 0.15.9625. Kind code `jira` (migration 4296). Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are hardcoded
anywhere: the secret is an admin-entered provider API token stored encrypted in
`ext_integration_settings.secret_enc` and never returned (the read shows `has_secret` only).

This closes audit gap #1 (settings completeness): the Jira kind had no issue-type/status mapping
fields, and `direction`, `conflict_policy` and `sync_interval_minutes` were stored but never
consumed. The consumer is built here; the fields are not removed.

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.base_url` | https URL | yes | Jira base URL. |
| `config.project_key` | regex `^[A-Z][A-Z0-9_]{1,19}$` | yes | The Jira project key. |
| `config.push_path` | string, 1–200 chars | no | Push endpoint path, default `/sync`. |
| `config.direction` | `two_way` / `inbound` / `outbound` | no | Default `two_way`. |
| `config.conflict_policy` | `manual` / `external_wins` / `local_wins` | no | Default `manual`. |
| `config.sync_interval_minutes` | 5–1440 | no | How often the tick starts a pass; default 60. |
| `config.issue_type_map` | record local entity_type → Jira issue type, max 6 entries, values 1–100 chars | no | Empty = provider default; unmapped values pass through. |
| `config.status_map` | record local status → Jira status, max 50 entries, values 1–100 chars | no | Empty = provider default; unmapped values pass through. |
| `secret` (16–2000 chars) | API token | yes | Bearer token for the Jira REST API. |

Enabling also requires a secret (shared DB rule: `ext_setting_save`) and, server-side in
`saveSetting`, a recent successful connection test: `POST .../jira/test` of the draft or stored
connection leaves a server-only activation proof (HMAC over the exact base_url, project_key and
secret, 10-minute expiry, never returned in any settings response, not client-suppliable).
Enabling, or changing base_url / project_key / secret while enabled, without a fresh matching
proof and a sealed secret is refused 422 and nothing is saved; changing any of those three
values invalidates the proof, a failed test revokes a proof for that exact connection, and
other fields of an already-enabled unchanged connection save without a new test. The settings
screen mirrors the gate: save stays disabled with an explanation until a fresh test of the
current draft succeeds.

## The tick (the consumer of the dead fields)

`JobsService` runs `runJiraSyncTick()` every 5 minutes (`JIRA_SYNC_TICK_MS = 300_000`,
registry code `jira_sync`, seeded in migration 9625, cadence `minutes`, default ON — the loop
itself does nothing while Jira is off, so a registry row never switches an external channel on).
The tick calls `ExternalIntegrationsService.jiraSyncTick()`, which starts a pass only when
`jira_sync_tick_due()`: Jira enabled, `sync_interval_minutes` in 5–1440, and no pass started
inside the interval (a `running` pass older than 30 minutes counts as stale). One pass already
running blocks a second one. A manual run-now (`POST /settings/integrations/external/jira/sync`,
System Admin, reason, audited) bypasses the interval, never the enabled/config checks.

A pass (`jira_sync_runs`, one row per pass, `trigger` tick/manual, `direction`, `status`
running/ok/failed/skipped, `counts`, `note`):

- **Push** (skipped when `direction` is `inbound`): links with status `linked` (new), `error`
  (failed), or `synced` + locally changed since last sync (`local_version` set and
  `updated_at > last_synced_at`). Inbound-only, paused, conflicted and already-synced unchanged
  links are skipped. The mapped issue type (from `issue_type_map`) and the mapped status (from
  `status_map`) ride in the stored event payload and in the provider body (`issue_type`,
  `status`) for Jira, so the audit trail shows what was actually sent.
- **Pull** (skipped when `direction` is `outbound`): Jira REST
  `GET {base_url}/rest/api/3/search?jql=project={project_key} AND updated >= -{interval}m`,
  Bearer = stored secret, `maxResults=100`, fields `key, issuetype, status, updated`. Issues
  already at the stored `external_version` count as `unchanged` and are skipped; each other
  issue is applied through `jira_sync_inbound` (reverse mapping: Jira status → `local_status`,
  Jira issue type → `entity_type`).
- **Conflict policy**: a conflict is a stale `base_version`, a link locally changed since last
  sync, or an unresolved conflict on the link. `manual` (default) records the conflict and
  leaves the link; `external_wins` applies the Jira state and clears the conflict; `local_wins`
  keeps the local state and records the skip. The same policy now decides the signed Jira
  inbound webhook (`POST /integrations/sync/jira/webhook`); ERP keeps `sync_event_inbound`
  unchanged.
- Run status is `ok` when the pass completes (per-link/per-issue failures are counted, never
  abort the pass); `failed` only when the pass itself throws.

## Links and relations

- `jira_sync_runs` (new table): `trigger`, `direction`, `status`, `counts` jsonb, `note`,
  `started_at`, `finished_at`. Guarded trigger (no direct writes except through the definer
  doors), RLS definer-only (`jira_sync_runs` in the closed-tables test), `app_grants.sql`
  REVOKE line, data-reset KEEP.
- Reuses `sync_links` / `sync_events` (4296) for the Jira links and the event log; the tick uses
  its own doors (`jira_sync_event_outbound`, `jira_sync_event_mark`, `jira_sync_inbound`) because
  `sync_event_outbound` requires a signed-in admin and a background pass has none.
- `job_registry` seed `jira_sync` (minutes, default ON); `job-gate.ts` `JOB_REGISTRY_CODES`
  gains `jira_sync`; the registry test reads the 9625 seed from both copies.
- API: `POST /settings/integrations/external/jira/sync` (run now), `GET .../jira/sync/runs`
  (runs + due + interval + direction + policy). Web: `ExternalIntegrations.tsx` Jira card
  (mapping editors, `number` + `map` field types; calendar/schedule `sync_interval_minutes`
  switched to `number` too) and `JiraActivity` (links, push, sync now, runs).
- OpenAPI 0.15.9625 + `schema.d.ts` hand-mirrored (`jiraSyncNow`, `listJiraSyncRuns`); verify
  with `npm run gen:api`.

## Follow-ups (not in this PR)

- ERP's `direction` / `conflict_policy` / `sync_interval_minutes` are the same shared config
  fields but the tick is Jira-only; ERP's dead fields remain unconsumed.
- The tick timer and the pull against a real Jira were not exercised in-process (API-only
  build, no live Jira); CI must run `external-integrations-jira-sync.test.ts`.
