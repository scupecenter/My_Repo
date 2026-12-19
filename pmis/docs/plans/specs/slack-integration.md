# Channel chat integration (Slack)

Migration 9986, contract 0.15.9986. Kind code `slack`. Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: the secret is an admin-entered JSON envelope (separate Settings fields
for `webhook_url`, `bot_token`, `signing_secret`) stored encrypted in
`ext_integration_settings.secret_enc` and never returned (the read shows `has_secret` only).

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Notify and inbound refuse while off; the connection test runs before and after activation. |
| `config.channel` | string 1–200 | yes | The channel messages are posted to. |
| `config.workspace_name` | string 1–200 | no | Shown on inbound messages. |
| `config.notify_on` | string[] | no | Event catalogue: `task_created`, `task_completed`, `task_overdue`, `record_submitted`, `record_approved`, `sla_breach`, `release_published`, `meeting_created`, `meeting_cancelled`, `meeting_decision`, `minutes_ready`, `recording_ready`, `transcript_ready`. Default: all. |
| `config.message_format` | `card` / `text` | no | Default `card` (Block Kit); `text` sends plain text. |
| `config.base_url` | https URL | no | Slack API base URL override; default `https://slack.com/api`. |
| `secret` (16–2000 chars) | JSON envelope | yes | `{"webhook_url", "bot_token?", "signing_secret?"}`. `webhook_url` is the incoming-webhook URL; `bot_token` posts via `chat.postMessage` when set; `signing_secret` verifies inbound events. |

Enabling also requires a secret (shared DB rule: `ext_setting_save`) carrying an outbound
credential — an https `webhook_url` or a `bot_token`; a `signing_secret` alone only verifies
inbound events, so enabling with one is refused 422 until an outbound credential is saved. The Settings card has
one password field per credential (`webhook_url` / `bot_token` / `signing_secret`, ar + en
labels); only filled fields are sent and the server merges them over the sealed envelope, so a
partial rotation never drops the other credentials (an empty string removes that one
credential; `clear_secret` wipes the whole envelope; delete returns unconfigured with no
revival). The sealed secret is never shown. Activation is settings + screen entry + sealed
secret + connection test + enable/disable/delete, with the server link already wired: no
server environment and no later code.

## Links and relations

- `slack_messages` (new table): `direction` inbound/outbound, `channel`, `workspace_name`,
  `entity_type`/`local_id` (same vocabulary as `sync_links`: task, record, site, contractor,
  invoice, document), `external_id`, `event_type`, `title`, `text`, `status`, `dedup_key`
  UNIQUE, `payload`, `note`. Guarded by the `ext_guarded()` trigger, RLS definer-only
  (9178 pattern), data-reset KEEP.
- Outbound rows reference the system record named by `entity_type`/`local_id`; the inbound
  door notes whether that record exists (`linked to …` / `unlinked: no … with id …`).
- The Alerts > Outbound chat destination (migration 5066) is unchanged and separate: it
  posts notification titles only, while this kind posts full Block Kit messages and
  receives events.

## Triggers

- Outbound: the audited admin/automation endpoint `POST
  /settings/integrations/external/slack/notify` is the single firing point. It takes
  `event_type` (must be in the configured `notify_on` catalogue), `entity_type`,
  `local_id`, `title`, `text`, `reason`. No silent auto-posting is wired into task or
  record flows; no background job is added.
- Inbound: `POST /integrations/slack/events` (public). Slack signs the request
  (`X-Slack-Signature: v0=<HMAC-SHA256(signing_secret, 'v0:<ts>:<body>')>`,
  `X-Slack-Request-Timestamp` at most 300 seconds old); 401 without a configured
  signing secret or on a bad signature. The raw body is kept for the signature check
  (global raw body in `app.factory.ts`). A `url_verification` challenge is answered with
  `{"challenge": …}`. The signed job is `slack_inbound`.
- Connection test: `POST /settings/integrations/external/slack/test-connection` (admin,
  reason, audited `connection_test` row) proves the stored data against Slack (`auth.test`
  with a bot token, else a real webhook test post) before activation — configured but still
  off, no 403; a missing credential is a 422 — and again after activation. Notify and
  inbound keep refusing while off.

## Input

- Outbound: the system event (`event_type`, entity reference, title, text) from the
  caller of the notify endpoint; the channel, workspace name, event catalogue, message
  format and API base URL from the stored setting; the webhook URL / bot token from the
  stored secret envelope.
- Inbound: the Slack Events API payload (channel, workspace, entity reference, event
  type, title, text), signed with the signing secret.

## Output

- Outbound: a Block Kit message (or plain text) POSTed to the admin-configured incoming
  webhook, or `chat.postMessage` on the Slack API when a bot token is set — all three
  outbound calls (webhook post, `chat.postMessage`, `auth.test`) go through `pinnedFetch`:
  only addresses that passed the public-address check in the same attempt are connected to
  (SSRF/DNS-rebinding blocked) and redirects are never followed. A provider failure keeps the message
  row with status `failed` and the error as its note; a posted message is marked
  `sent` with its `external_id` (`ts`).
- Inbound: one `slack_messages` row, direction `inbound`, status `processed`, with a
  link note; a replay of the same signed bytes is deduped by SHA-256 of the raw body
  and returns `{"duplicate": true}`.
- Read: `GET /settings/integrations/external/slack/messages` lists the log (200 rows,
  `Cache-Control: no-store`).

## Files

- `pmis/db/sql/9986_external_integrations_slack.sql` + Prisma mirror
  `pmis/apps/api/prisma/migrations/9986_external_integrations_slack/migration.sql`
  (byte-identical)
- `pmis/apps/api/src/integrations/external-integrations.service.ts` — kind, config
  fields, `slackNotify`, `slackMessages`, `requireSlackEvents`, `slackEvents`
- `pmis/apps/api/src/integrations/external-integrations.controller.ts` —
  `SlackSettingsController`, `SlackEventsController`
- `pmis/apps/api/src/app.factory.ts` — raw body for `/integrations/slack/events`
- `pmis/apps/api/src/app.module.ts`, `pmis/apps/api/src/app_grants.sql`,
  `pmis/docs/ops/data-reset.md`
- `pmis/apps/web/src/api/settings.ts`, `pmis/apps/web/src/pages/settings/Settings.tsx`,
  `pmis/apps/web/src/pages/settings/ExternalIntegrations.tsx`,
  `pmis/apps/web/src/i18n/en.json`, `pmis/apps/web/src/i18n/ar.json`,
  `pmis/apps/web/src/mocks/realApi.ts`
- `pmis/contracts/openapi.yaml`, `pmis/apps/web/src/api/schema.d.ts`
  (hand-mirrored; verify with `npm run gen:api`)
- `pmis/apps/api/test/external-integrations-slack.test.ts` (not executed locally; CI runs it)

## Verification

- Settings are off by default; a viewer cannot read or save them; enabling needs a
  channel and a secret; the secret is never returned.
- Connection test before activation: configured-but-off tests with no 403 and is recorded;
  notify still refuses (403) while off; unconfigured test is a 422 naming what to save.
- Partial rotation: replacing only `bot_token` keeps `webhook_url` and `signing_secret`
  (inbound challenge still answered; clearing `bot_token` falls back to webhook mode);
  a non-envelope secret or unknown credential key is a 422.
- Notify refuses an event outside `notify_on`; a refused provider URL is recorded
  `failed`.
- Inbound: unsigned 401, bad signature 401, `url_verification` answered, signed event
  recorded once.

## Merge order

Sequence: #4054, then #4055, then #3883 (this carrier), then #4052, then #3884. Migrations
9986 (Slack), 99986 (Teams, cumulative) and 9896 with their mirrors and reservations stay
intact; the jscpd baseline is not raised.
