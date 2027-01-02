# Calendar sync integration (Google / Outlook)

Migration 9993, contract 0.15.9993. Kind code `calendar`. Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: the secret is one sealed envelope entered part by part from the settings
card (`google_service_account_key` / `outlook_client_secret`, one password field each, partial
rotation merges over the stored envelope so the other credential survives), stored encrypted
in `ext_integration_settings.secret_enc` and never returned (the read shows `has_secret`
only). There is no pasted-token fallback and no OAuth door for this kind. The service
acquires access tokens itself through pinned outbound calls (SSRF/DNS-rebinding blocked, no
redirects); tokens are cached only under a credential-fingerprint key and never stored.

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.calendar_provider` | `google` / `outlook` | yes | The provider to sync with. |
| `config.calendar_id` | string 1–200 | yes | The calendar to read and write (`primary` for Google). |
| `config.client_id` | string | Outlook | Outlook app client id (app-only client-credentials flow). |
| `config.tenant_id` | string | Outlook | Outlook tenant id. |
| `config.outlook_user_id` | string (UPN/GUID) | Outlook | Mailbox owner whose calendar is synced; every Graph path is `/users/{outlook_user_id}/...` (`/me` is delegated-only and never used). |
| `config.timezone` | string | no | Timezone for all-day and floating events. |
| `config.direction` | `two_way` / `inbound` / `outbound` | no | Default `two_way`. Enforced: `inbound` refuses push (403), `outbound` refuses pull (403). |
| `config.sync_interval_minutes` | 5–1440 | no | How often the scheduled sync runs (default 15 when unset). Enforced by the signed `calendar_sync` job: while enabled it pulls (inbound/two_way) and pushes due links (outbound/two_way) at most once per interval. |
| `secret.google_service_account_key` | JSON key content | Google | Entered in its own password field; validated as a service-account key on save. |
| `secret.outlook_client_secret` | string | Outlook | Entered in its own password field. Rotating one part never drops the other; an empty part removes only that credential. |

Enabling requires the provider's credential part (named in the 422 when missing) on top of
the shared DB secret rule. The connection test runs before activation (configured but off:
no 403, fresh token with no cache, attempt recorded as a `connection_test` sync-log row)
and after it; push/pull/links/freebusy refuse while off. Deleting the settings from the
card wipes config and the sealed secret and switches off in one audited save; the card
returns unconfigured and re-enabling from the wiped state without a new credential is
refused. Outlook needs the application permission `Calendars.ReadWrite` with admin consent,
scoped to the mailbox by an Application Access Policy.

## Links and relations

- No parallel calendar link/event tables: shared and per-person links are rows of the
  one `sync_links` table (migration 4296, system `calendar`,
  `payload.calendar.scope` shared/user) carrying `provider`, `calendar_id`,
  `entity_type` (`task` / `record` / `site`), `local_id` (the system row id, UUID),
  `external_event_id`, `title`, `start_date`, `end_date`, `direction`, `status`,
  `local_version`, `external_version`, `payload`. UNIQUE `(system, entity_type,
  local_id)` and `(system, external_id)` (scoped hash of provider/calendar/event).
  Guarded by the `ext_guarded()` trigger, definer-only, data-reset KEEP.
- The audited log/dedupe record is `sync_events` (system `calendar`): `link_id` FK to
  `sync_links`, `direction`, `event_type`, `external_id`, `status`, `note`,
  `dedup_key` UNIQUE. Same guard/KEEP; outbound retry only in
  `automation_event_outbox`.
- Every link verifies the local row exists before it is saved (door
  `calendar_local_exists`): task → `task_instances`, record → `register_records`,
  site → `sites`. A missing row is 404 `not_found`; no orphan link can be created.
- Closes the calendar-sync gap noted in HANDOVER N-094 ("SMS and calendar sync are
  not built").

## Triggers

- Scheduled: the signed `calendar_sync` job (job_registry, seeded ON; switchable in
  Settings > Logs > Scheduler) runs automatically every `sync_interval_minutes`
  (5–1440, default 15) once the kind is enabled — pull for inbound/two_way, push of
  due links for outbound/two_way — with no button press as part of activation.
  Off/unconfigured Calendar is a silent no-op; a provider failure is logged and
  retried next interval.
- Outbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/calendar/links/:id/push` is the manual firing point
  (the scheduled job pushes due links through the same door). The door resolves the
  effective event from the link and the source task (`planned_start` → start,
  `planned_date`/`due_date` → end, title from `task_definitions.name_en` +
  `sites.site_code`). No silent auto-posting is wired into task flows.
- Inbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/calendar/pull` (time_min/time_max) pulls provider
  events and matches them: Google via
  `extendedProperties.private.alm_entity_type` / `alm_local_id`, Outlook (app-only, `/users/{outlook_user_id}/calendars/{id}/events`) by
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

- `pmis/db/sql/202701021521_external_integrations_calendar.sql` + Prisma mirror
  `pmis/apps/api/prisma/migrations/202701021521_external_integrations_calendar/migration.sql`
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

This PR is built on the Teams (9619) and Channel chat (9620) PRs and merges after
them; rebase onto their merges if they land first.

## One calendar system (union repair)

The shared calendar and the per-person Google/Outlook connections are one system
governed by this catalog kind only: `per_user_enabled`, `google_client_id` /
`outlook_client_id`, `pull_days`, `conflict_policy` and the custom field mapping
(`field_map_title` / `field_map_start` / `field_map_end`, safe dotted paths) live in
the same config; `google_oauth_client_secret` / `outlook_oauth_client_secret` live in
the same sealed envelope. There is no separate calendar-sync admin setting, app store
or environment client (zero env secrets), and no second admin screen.

- Draft test: `POST .../calendar/test-connection` accepts unsaved `config`/`secret`
  parts, merges them over the stored ones, tests exactly those values over pinned
  HTTPS, and stores only the fingerprint-bound activation proof (10 minutes). Enabling
  or changing the tested connection without a fresh matching proof is refused.
- Full delete: `DELETE .../calendar` (and a wipe save) deletes config, sealed secret,
  links, sync log, per-person connections/tokens, OAuth states and outbox rows in one
  audited transaction; nothing revives.
- Sole Outbox: every outbound delivery (shared link push, per-person task
  create/update/delete) is enqueued once in `automation_event_outbox` under a canonical
  dedupe key; retry backoff and dead-letter (5 attempts) live only there and the
  scheduled job drains due rows. `sync_events` (system `calendar`) is the audited log/dedupe record.
- Inbound is applied locally: a linked task takes the provider start as `planned_date`
  (never the SLA `due_date`); `conflict_policy` is `manual` (flag), `external_wins`
  (apply) or `local_wins` (keep). Pagination follows Google `nextPageToken` and the
  host-pinned Outlook `@odata.nextLink`, bounded at 100 pages.
