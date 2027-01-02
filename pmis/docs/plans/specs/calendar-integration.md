# Calendar sync integration (Google / Outlook)

Migration 9621, contract 0.15.9621. Kind code `calendar`. Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: the secret is an admin-entered OAuth client secret or service-account
JSON key stored encrypted in `ext_integration_settings.secret_enc` and never returned
(the read shows `has_secret` only). The service acquires access tokens itself; they are
never stored.

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.calendar_provider` | `google` / `outlook` | yes | The provider to sync with. |
| `config.calendar_id` | string 1–200 | yes | The calendar to read and write (`primary` for Google). |
| `config.client_id` | string | no | OAuth client id (Google service account or Outlook app). |
| `config.tenant_id` | string | no | Outlook tenant id (client-credentials flow). |
| `config.timezone` | string | no | Timezone for all-day and floating events. |
| `config.direction` | `two_way` / `inbound` / `outbound` | no | Default `two_way`. |
| `config.sync_interval_minutes` | 5–1440 | no | How often the scheduled sync runs. |
| `secret` (16–2000 chars) | OAuth secret / JSON key | yes | OAuth client secret, service-account JSON key, or a plain pasted Bearer token (fallback). |

Enabling also requires a secret (shared DB rule: `ext_setting_save`).

## Links and relations

- `calendar_links` (new table): `provider`, `calendar_id`, `entity_type` (`task` /
  `record` / `site`), `local_id` (the system row id, UUID), `external_event_id`,
  `title`, `start_date`, `end_date`, `direction`, `status`, `local_version`,
  `external_version`, `payload`. UNIQUE `(provider, calendar_id, external_event_id)`
  and `(provider, entity_type, local_id)`. Guarded by the `ext_guarded()` trigger, RLS
  definer-only (9178 pattern), data-reset KEEP.
- `calendar_events` (new table): `link_id` FK to `calendar_links`, `provider`,
  `direction`, `event_type`, `external_event_id`, `status`, `note`, `dedup_key` UNIQUE.
  The deduplicated inbound/outbound sync log. Same guard/RLS/KEEP.
- Every link verifies the local row exists before it is saved (door
  `calendar_local_exists`): task → `task_instances`, record → `register_records`,
  site → `sites`. A missing row is 404 `not_found`; no orphan link can be created.
- Closes the calendar-sync gap noted in HANDOVER N-094 ("SMS and calendar sync are
  not built").

## Triggers

- Outbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/calendar/links/:id/push` is the single firing point.
  The door resolves the effective event from the link and the source task
  (`planned_start` → start, `planned_date`/`due_date` → end, title from
  `task_definitions.name_en` + `sites.site_code`). No silent auto-posting is wired
  into task flows; no background job is added.
- Inbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/calendar/pull` (time_min/time_max) pulls provider
  events and matches them: Google via
  `extendedProperties.private.sham_entity_type` / `sham_local_id`, Outlook by
  `external_event_id`. There is no inbound webhook in v1 (provider push channels
  need registration; pull is the inbound path).
- Busy times: `GET /settings/integrations/external/calendar/freebusy` returns busy
  blocks only, never event titles or attendees.

## Input

- Outbound: the linked system row (task planned dates, record/site), the provider and
  calendar id from the stored setting, the access token acquired by the service.
- Inbound: provider events in the requested window, with the Sham link properties
  (Google) or the external event id (Outlook).

## Output

- Outbound: a provider event (create or update) in the admin-configured calendar;
  the link is marked `synced` with the `external_event_id`, or `failed` with the
  error. A provider that cannot be reached is 502.
- Inbound: matched events are applied to their links; an event with no link is
  counted `unlinked`; a date divergence is a `conflict` and is never silently
  applied. The pull returns `{received, applied, duplicates, conflicts, unlinked}`.
- Read: `GET /settings/integrations/external/calendar/links` lists links and the sync
  log (`Cache-Control: no-store`).

## Files

- `pmis/db/sql/202701021550_external_integrations_calendar.sql` + Prisma mirror
  `pmis/apps/api/prisma/migrations/202701021550_external_integrations_calendar/migration.sql`
  (byte-identical)
- `pmis/apps/api/src/integrations/external-integrations.service.ts` — kind, config
  fields, `calendarAccessToken`, `calendarSetting`, `saveCalendarLink`,
  `listCalendarLinks`, `pushCalendarLink`, `pullCalendar`, `calendarFreeBusy`
- `pmis/apps/api/src/integrations/external-integrations.controller.ts` —
  `CalendarSettingsController`
- `pmis/apps/api/src/app.module.ts`, `pmis/apps/api/src/app_grants.sql`,
  `pmis/docs/ops/data-reset.md`
- `pmis/apps/web/src/api/settings.ts`, `pmis/apps/web/src/pages/settings/Settings.tsx`,
  `pmis/apps/web/src/pages/settings/ExternalIntegrations.tsx`,
  `pmis/apps/web/src/i18n/en.json`, `pmis/apps/web/src/i18n/ar.json`,
  `pmis/apps/web/src/mocks/realApi.ts`
- `pmis/contracts/openapi.yaml`, `pmis/apps/web/src/api/schema.d.ts`
  (hand-mirrored; verify with `npm run gen:api`)
- `pmis/apps/api/test/external-integrations-calendar.test.ts` (not executed locally;
  CI runs it)

## Verification

- Settings are off by default; a viewer cannot read or save them; enabling needs a
  provider and a calendar id; the secret is never returned.
- A link to a local row that does not exist is 404; the list is empty otherwise.
- Push of an unknown link is 404; pull and busy times are 502 while the provider is
  unreachable.
- Positive link/push coverage needs a seeded task/site fixture, which does not exist
  in the test helpers; the tests above are guard-focused by design.

## Merge order

This PR is built on the Teams (9619) and Channel chat (9615) PRs and merges after
them; rebase onto their merges if they land first.
