# Channel chat integration (Slack)

Migration 12402, contract 0.15.12402. Kind code `slack`. Off by default; a System Admin
enables it in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: the secret is an admin-entered JSON envelope stored encrypted in
`ext_integration_settings.secret_enc` and never returned (the read shows `has_secret` only).

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.channel` | string 1–200 | yes | The channel messages are posted to. |
| `config.workspace_name` | string 1–200 | no | Shown on inbound messages. |
| `config.notify_on` | string[] | no | Event catalogue: `task_created`, `task_completed`, `task_overdue`, `record_submitted`, `record_approved`, `sla_breach`, `release_published`. Default: all. |
| `config.message_format` | `card` / `text` | no | Default `card` (Block Kit); `text` sends plain text. |
| `config.base_url` | https URL | no | Slack API base URL override; default `https://slack.com/api`. |
| `secret` (16–2000 chars) | JSON envelope | yes | `{"webhook_url", "bot_token?", "signing_secret?"}`. `webhook_url` is the incoming-webhook URL; `bot_token` posts via `chat.postMessage` when set; `signing_secret` verifies inbound events. |

Enabling also requires a secret (shared DB rule: `ext_setting_save`).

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
  (`app.factory.ts` regex). A `url_verification` challenge is answered with
  `{"challenge": …}`. The signed job is `slack_inbound`.

## Input

- Outbound: the system event (`event_type`, entity reference, title, text) from the
  caller of the notify endpoint; the channel, workspace name, event catalogue, message
  format and API base URL from the stored setting; the webhook URL / bot token from the
  stored secret envelope.
- Inbound: the Slack Events API payload (channel, workspace, entity reference, event
  type, title, text), signed with the signing secret.

## Output

- Outbound: a Block Kit message (or plain text) POSTed to the admin-configured incoming
  webhook, or `chat.postMessage` on the Slack API when a bot token is set — both after
  the public-address check (`checkWebhookUrl`). A provider failure keeps the message
  row with status `failed` and the error as its note; a posted message is marked
  `sent` with its `external_id` (`ts`).
- Inbound: one `slack_messages` row, direction `inbound`, status `processed`, with a
  link note; a replay of the same signed bytes is deduped by SHA-256 of the raw body
  and returns `{"duplicate": true}`.
- Read: `GET /settings/integrations/external/slack/messages` lists the log (200 rows,
  `Cache-Control: no-store`).

## Files

- `pmis/db/sql/12402_external_integrations_slack.sql` + Prisma mirror
  `pmis/apps/api/prisma/migrations/12402_external_integrations_slack/migration.sql`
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
- Notify refuses an event outside `notify_on`; a refused provider URL is recorded
  `failed`.
- Inbound: unsigned 401, bad signature 401, `url_verification` answered, signed event
  recorded once.

## Merge order

This PR is built on the Teams PR (migration 9619) and merges after it; rebase onto the
Teams merge if it lands first.
