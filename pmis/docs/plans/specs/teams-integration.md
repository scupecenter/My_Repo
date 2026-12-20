# Team chat integration (Microsoft Teams)

Migration 9619, contract 0.15.9619. Kind code `teams`. Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: the secret is an admin-entered JSON envelope stored encrypted in
`ext_integration_settings.secret_enc` and never returned (the read shows `has_secret` only).

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.channel` | string 1–200 | yes | The channel messages are posted to. |
| `config.team_name` | string 1–200 | no | Shown on inbound messages. |
| `config.notify_on` | string[] | no | Event catalogue: `task_created`, `task_completed`, `task_overdue`, `record_submitted`, `record_approved`, `sla_breach`, `release_published`. Default: all. |
| `config.message_format` | `card` / `text` | no | Default `card` (MessageCard); `text` sends plain text. |
| `secret` (16–2000 chars) | JSON envelope | yes | `{"webhook_url", "security_token?"}`. `webhook_url` is the Teams incoming-webhook URL; `security_token` signs inbound calls. |

Enabling also requires a secret (shared DB rule: `ext_setting_save`).

## Links and relations

- `teams_messages` (new table): `direction` inbound/outbound, `channel`, `team_name`,
  `entity_type`/`local_id` (same vocabulary as `sync_links`: task, record, site, contractor,
  invoice, document), `external_id`, `event_type`, `title`, `text`, `status`, `dedup_key`
  UNIQUE, `payload`, `note`. Guarded by the `ext_guarded()` trigger, RLS definer-only
  (9178 pattern), data-reset KEEP.
- Outbound rows reference the system record named by `entity_type`/`local_id`; the inbound
  door notes whether that record exists (`linked to …` / `unlinked: no … with id …`).
- The Alerts > Outbound chat destination (migration 5066) is unchanged and separate: it
  posts notification titles only, while this kind posts full cards and receives events.

## Triggers

- Outbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/teams/notify` is the single firing point. It takes
  `event_type` (must be in the configured `notify_on` catalogue), `entity_type`,
  `local_id`, `title`, `text`, `reason`. No silent auto-posting is wired into task or
  record flows; no background job is added.
- Inbound: `POST /integrations/teams/webhook` (public). The caller signs the raw body
  with the configured `security_token` (`Authorization: HMAC <base64
  HMAC-SHA256(raw body, security_token)>`); 401 without a configured token or on a bad
  signature. The raw body is kept for the signature check (`app.factory.ts` regex).
  The signed job is `teams_inbound`.

## Input

- Outbound: the system event (`event_type`, entity reference, title, text) from the
  caller of the notify endpoint; the channel, team name, event catalogue and message
  format from the stored setting; the webhook URL from the stored secret envelope.
- Inbound: the Teams outgoing-webhook payload (channel, team name, entity reference,
  event type, title, text), signed with the security token.

## Output

- Outbound: a MessageCard (or plain text) POSTed to the admin-configured Teams
  incoming-webhook URL, after the public-address check (`checkWebhookUrl`). A provider
  failure keeps the message row with status `failed` and the error as its note.
- Inbound: one `teams_messages` row, direction `inbound`, status `processed`, with a
  link note; a replay of the same signed bytes is deduped by SHA-256 of the raw body
  and returns `{"duplicate": true}`.
- Read: `GET /settings/integrations/external/teams/messages` lists the log (200 rows,
  `Cache-Control: no-store`).

## Files

- `pmis/db/sql/9619_external_integrations_teams.sql` + Prisma mirror
  `pmis/apps/api/prisma/migrations/9619_external_integrations_teams/migration.sql`
  (byte-identical)
- `pmis/apps/api/src/integrations/external-integrations.service.ts` — kind, config
  fields, `teamsNotify`, `teamsMessages`, `requireTeamsWebhook`, `teamsWebhook`
- `pmis/apps/api/src/integrations/external-integrations.controller.ts` —
  `TeamsSettingsController`, `TeamsWebhookController`
- `pmis/apps/api/src/app.factory.ts` — raw body for `/integrations/teams/webhook`
- `pmis/apps/api/src/app.module.ts`, `pmis/apps/api/src/app_grants.sql`,
  `pmis/docs/ops/data-reset.md`
- `pmis/apps/web/src/api/settings.ts`, `pmis/apps/web/src/pages/settings/Settings.tsx`,
  `pmis/apps/web/src/pages/settings/ExternalIntegrations.tsx`,
  `pmis/apps/web/src/i18n/en.json`, `pmis/apps/web/src/i18n/ar.json`,
  `pmis/apps/web/src/mocks/realApi.ts`
- `pmis/contracts/openapi.yaml`, `pmis/apps/web/src/api/schema.d.ts`
  (hand-mirrored; verify with `npm run gen:api`)
- `pmis/apps/api/test/external-integrations-teams.test.ts` (not executed locally; CI runs it)

## Verification

- Settings are off by default; a viewer cannot read or save them; enabling needs a
  channel and a secret; the secret is never returned.
- Notify refuses an event outside `notify_on`; a refused provider URL is recorded
  `failed`.
- Inbound: unsigned 401, bad signature 401, signed event recorded once, replay is a
  duplicate.

## Microsoft Graph completion (migration 99986)

Off by default like the kind itself; the admin enters data and activates, nothing else.
Config adds `graph_enabled`, `tenant_id`, `client_id`, `organizer_upn`, `team_id`,
`channel_id`, `cloud` (`global`/`us_gov`/`china` — sovereign endpoints are an enum, never a
free URL), `timezone`, and the switches `auto_create_meetings`, `sync_recording`,
`sync_transcript`, `apply_transcript_as_minutes`, `post_decisions`, `post_minutes`,
`record_automatically`, `allow_transcription`, `lobby_bypass`. The secret envelope gains
`client_secret` (still encrypted, never returned; the settings screen takes webhook URL,
security token and client secret as separate password fields). Enabling Graph with missing
data is refused naming every missing field.

- OAuth: client-credentials against the tenant authority; the token is cached in memory
  only, never stored or logged. Graph calls pass the public-address check, never follow
  redirects, and surface only status + Graph error code.
- `POST /settings/integrations/external/teams/test-connection` (System Admin): completeness,
  token, organizer, team/channel checks; every result is recorded in
  `teams_connection_tests`, pass or fail.
- Meetings: `POST .../teams/meetings/:id/create|update|cancel|sync`, `GET .../teams/meetings/:id`.
  Create is idempotent (one `teams_meeting_links` row per Connect meeting), invitees come
  from the meeting participants, the join URL is written back to the meeting. With
  `auto_create_meetings` on, creating a Connect meeting with provider `teams` creates the
  Teams meeting automatically (a Graph failure is recorded on the link, never blocks the
  meeting); update and cancel follow the meeting. Sync pulls recording URL, transcript
  text and attendance into the link; the transcript becomes the minutes only when
  `apply_transcript_as_minutes` is on and no minutes exist yet. The meeting screen shows
  status, join, recording, transcript and attendance with create/sync/cancel for the organizer.
- Channel messages go through Graph (`/teams/{team}/channels/{channel}/messages`) when
  team/channel ids are set; the incoming webhook stays the fallback.
- Triggers: a meeting decision writes the general integration outbox (when its switch is
  on) and queues a `meeting_decision` Teams message; meeting created/cancelled queue their
  events; `POST .../teams/dispatch` (System Admin) sends the queue and creates queued
  automatic meetings, and the signed `teams_dispatch` scheduler drains the same queue
  every minute (failed rows retry up to 3 attempts, then stay failed with the reason),
  so activation alone is enough and the button is only an immediate manual pass. `notify_on` gains `meeting_created`, `meeting_cancelled`,
  `meeting_decision`, `minutes_ready`, `recording_ready`, `transcript_ready`.
- Permissions/RLS: `teams_meeting_links` and `teams_connection_tests` are guarded and
  RLS definer-only like `teams_messages`, data-reset KEEP. Meeting doors require the
  organizer or a settings admin; the link read requires a participant or a settings admin;
  test/dispatch require `admin.settings` edit inside the database.
- Acceptance with a real tenant (app registration with application permissions
  `OnlineMeetings.ReadWrite.All`, `Calendars.ReadWrite`, `ChannelMessage.Send` and admin
  consent, plus a Teams meeting policy allowing recording/transcription) is the customer's
  activation step; the code, settings, test, triggers and negatives ship complete.

- Decision identity is single: dedup key `decision:<decision_id>` on the Teams queue and
  the outbox row (`connect_meeting_decisions`, record id = decision id) are the same event;
  the committee bridge (E) consumes that identity instead of recording a parallel decision.
- The connection test runs before activation (saved, not yet enabled) and after it; its
  completeness is the Graph data, never the enable toggle. Enabling Graph requires a client
  secret after the save (new, merged, or stored and not cleared). A partial secret rotation
  from the screen merges over the stored envelope, so rotating one password field never
  wipes the others. Delete on the Teams card wipes config and the sealed secret in one
  audited save; the kind returns unconfigured and nothing sends or receives afterwards.
- Secrets run on the generic Connect framework (#4054, migration 9991): the Teams envelope
  is sealed by the one framework secret vault (rotation without re-entry, legacy v1 readable),
  the config surface is the framework-adopted shape plus the Graph fields, and the connection
  test/meeting doors follow the Google Meet (99989) pattern on the same framework. No second
  secret store and no per-program code after the admin enters data and activates.
