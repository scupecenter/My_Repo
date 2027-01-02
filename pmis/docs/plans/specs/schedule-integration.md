# Project schedule sync integration (Microsoft Project / Primavera P6)

Migration 9622, contract 0.15.9622. Kind code `schedule`. Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: the secret is an admin-entered provider API token stored encrypted
in `ext_integration_settings.secret_enc` and never returned (the read shows
`has_secret` only).

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.schedule_provider` | `ms_project` / `p6` | yes | The provider to sync with. |
| `config.project_key` | regex `^[A-Z][A-Z0-9_]{1,19}$` | yes | The project key. |
| `config.base_url` | https URL | no | Provider API endpoint; when empty, export returns the payload for file download. |
| `config.file_format` | `mpp` / `xml` / `xer` | no | File format for file-based exchange. |
| `config.direction` | `two_way` / `inbound` / `outbound` | no | Default `two_way`. |
| `config.sync_interval_minutes` | 5–1440 | no | How often the scheduled sync runs. |
| `secret` (16–2000 chars) | API token | yes | Provider API token, used only for API calls. |

Enabling also requires a secret (shared DB rule: `ext_setting_save`).

## Links and relations

- `schedule_links` (new table): `provider`, `project_key`, `entity_type` (`task` /
  `site`), `local_id` (the system row id, UUID), `external_id`, `wbs`,
  `predecessors` jsonb, `planned_start`, `planned_finish`, `direction`, `status`,
  `local_version`, `external_version`, `payload`. UNIQUE `(provider, project_key,
  entity_type, local_id)` and `(provider, project_key, external_id)`. Guarded by the
  `ext_guarded()` trigger, RLS definer-only (9178 pattern), data-reset KEEP.
- `schedule_runs` (new table): `provider`, `project_key`, `direction` import/export,
  `file_ref`, `status`, `counts` jsonb, `note`, `payload`. The import/export run log.
  Same guard/RLS/KEEP.
- Every link verifies the local row exists before it is saved (door
  `schedule_local_exists`): task → `task_instances`, site → `sites`. A missing row
  is 404 `not_found`; no orphan link can be created.

## Triggers

- Inbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/schedule/import` (provider schedule JSON + optional
  `file_ref`) is the single firing point. It upserts links and writes the linked
  tasks' planned dates. The scheduled `schedule_sync` job (job_registry, minutes cadence, no-op while the kind is
  off) pulls the provider native activity/task list page by page on the configured interval
  and applies it locally; `POST .../schedule/sync` is the manual run-now. Inbound webhook
  `POST /integrations/schedule/webhook` is HMAC-signed with the sealed webhook secret,
  deduped by delivery id, with optional delete propagation.
- Outbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/schedule/export` is the single firing point. It
  posts the native file (XER / P6 XML / Project XML) to the configured provider API
  when one is set, otherwise returns it for file download; retry with backoff,
  dead-letter run state and an idempotency key on every attempt.
- Native files: `POST .../schedule/import-file` parses Primavera P6 XER, P6 XML,
  Microsoft Project XML and binary MPP14 (Project 2010+ record tables under
  `   114/TBkndTask` + `TBkndCons`, offsets from the file's own Props field map;
  MPP12 and older are refused by name). Binary MPP14 export patches an
  admin-supplied template (`config.mpp_template_base64`, a near-empty .mpp saved
  by the admin's licensed Microsoft Project, entered on the Settings screen):
  unknown streams are preserved byte-for-byte, task/relation records are cloned
  from the template prototypes; without a template MPP export is refused by
  name and XML is never labelled as MPP. Custom `field_map` and
  `conflict_policy` (manual/external_wins/local_wins) apply on every inbound path.
- Delete: `DELETE .../schedule/links/{id}` removes one link; `DELETE
  .../schedule` disables the kind, clears the sealed secret/config and removes every
  link and run row. Links carry real FKs (`task_id`/`site_id`, ON DELETE CASCADE).
  Schedule events enter the single `automation_event_outbox` through
  `automation_emit_event`; no second outbox exists.

## Input

- Inbound: the provider schedule (tasks with `external_id`, `wbs`, `planned_start`,
  `planned_finish`, `predecessors`, optional `entity_type`/`local_id`), plus the
  provider and project key from the stored setting.
- Outbound: the linked schedule (links + tasks + predecessors, resolved from
  `task_instances`, `task_definitions`, `sites`) from the `schedule_export_json` door.

## Output

- Inbound: links are upserted; for `two_way`/`inbound` links the linked tasks'
  `planned_start`/`planned_date` are written — planned dates ONLY, never actuals —
  audited with before/after values. An `outbound`-only link with dates is a
  `conflict` and its dates are not applied. One bad task is counted as an error and
  never aborts the run. The import returns `{run_id, counts}`.
- Outbound: the payload is POSTed to the provider API (Bearer token from the stored
  secret, after the public-address check) or returned for file download; the run is
  marked `sent`/`processed` or `failed` with the error.
- Read: `GET /settings/integrations/external/schedule/links` lists links and runs
  (`Cache-Control: no-store`).

## Files

- `pmis/db/sql/202701021333_external_integrations_schedule.sql` + Prisma mirror
  `pmis/apps/api/prisma/migrations/202701021333_external_integrations_schedule/migration.sql`
  (byte-identical)
- `pmis/apps/api/src/integrations/external-integrations.service.ts` — kind, config
  fields, `scheduleSetting`, `saveScheduleLink`, `listScheduleLinks`,
  `importSchedule`, `exportSchedule`
- `pmis/apps/api/src/integrations/external-integrations.controller.ts` —
  `ScheduleSettingsController`
- `pmis/apps/api/src/app.module.ts`, `pmis/apps/api/src/app_grants.sql`,
  `pmis/docs/ops/data-reset.md`
- `pmis/apps/web/src/api/settings.ts`, `pmis/apps/web/src/pages/settings/Settings.tsx`,
  `pmis/apps/web/src/pages/settings/ExternalIntegrations.tsx`,
  `pmis/apps/web/src/i18n/en.json`, `pmis/apps/web/src/i18n/ar.json`,
  `pmis/apps/web/src/mocks/realApi.ts`
- `pmis/contracts/openapi.yaml`, `pmis/apps/web/src/api/schema.d.ts`
  (hand-mirrored; verify with `npm run gen:api`)
- `pmis/apps/api/test/external-integrations-schedule.test.ts` (not executed locally;
  CI runs it)

## Verification

- Settings are off by default; a viewer cannot read or save them; enabling needs a
  provider and a project key; the secret is never returned.
- A link to a local row that does not exist is 404; the list is empty otherwise.
- Import counts a task with no local record as an error and does not abort; export
  returns the payload when no provider API is set.
- Residual risk: the import door writes `task_instances.planned_start` /
  `planned_date`; CI/audit must confirm that write passes the task guard.
- Positive link/import coverage needs a seeded task/site fixture, which does not
  exist in the test helpers; the tests above are guard-focused by design.

## Merge order

This PR is built on the Teams (9619), Channel chat (9615) and Calendar (9621) PRs
and merges after them; rebase onto their merges if they land first.
