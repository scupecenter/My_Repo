# Slack integration (channel chat, migration 99959, contract 0.15.99959)

Slack is an external integration kind (`slack`) in the one framework of migration 4296, beside
`teams` (9619). It is off by default. A System Admin enters the data in Settings > Security >
Integrations, tests the connection, and flips the toggle; after that everything runs by itself.
No code step, file or manual dispatch is part of activation.

## Admin data (all in the settings card)

- Config: `channel` (required to enable), `workspace_name`, `notify_on` (the framework catalogue:
  task_created, task_completed, task_overdue, record_submitted, record_approved, sla_breach,
  release_published, decision_recorded, decision_approved), `message_format` (card = Block Kit,
  text), optional API `base_url`, OAuth `oauth_client_id`, `oauth_redirect_uri`, `oauth_scopes`.
- Secret: one JSON envelope, stored encrypted, never returned or logged:
  `{"webhook_url?", "bot_token?", "signing_secret?", "client_secret?"}`. Enabling without a
  channel or without a secret is refused 422 naming the missing field. A secret that is not a
  JSON envelope with at least one known key is refused 422.
- The card also carries: Test connection, Connect OAuth, List channels, Send queued now, a
  notify form (event, record, channel override, thread timestamp for replies) and the message
  log. Labels are generic in the UI (AH-32) and complete in English and Arabic.

## OAuth

Connect OAuth needs the kind enabled with `oauth_client_id`, `oauth_redirect_uri` and
`client_secret` in the envelope; each missing piece is a 422 naming the field. The start door
returns the authorize URL with a state that is HMAC-signed, expires in 10 minutes and is
single-use: its nonce is recorded as a queued `oauth_start` row and consumed by the store door,
so a replayed callback stores nothing twice. The public callback verifies the state (401 on a
bad or expired state), exchanges the code at `oauth.v2.access` (422 naming the provider error
on a refused code), merges the returned bot token into the encrypted envelope and stores it
through the signed `slack_oauth` job door (`slack_oauth_store`), which also merges the workspace
name, team id and bot user id into config and audits. No token is returned.

## Connection test

Every test is recorded in the log, pass or fail. With a bot token it calls `auth.test` and then
checks that the configured channel exists in `conversations.list`; the structured result names
the workspace, the channel and whether it was found. With only a webhook URL it checks the URL
address and says plainly that this is not a provider verification. With no secret it says so.
The test never returns a secret.

## Messages both ways

- Outbound: the one framework notify point posts Block Kit (or text). With a bot token it uses
  `chat.postMessage`, so a channel override and a thread reply (`thread_ts`) work; with only
  the incoming webhook it posts to the configured channel, and a channel override or thread
  reply is recorded failed naming the missing bot token. A refused provider URL or a provider
  error is recorded `failed` with the reason, never lost.
- Channels: the admin channel list (`conversations.list`) needs a bot token (422 without one);
  a provider refusal is 403 naming the provider error.
- Inbound events: public, `X-Slack-Signature` v0 HMAC over `v0:<timestamp>:<raw body>` with the
  signing secret, at most 300 seconds old; unsigned, bad and stale are 401. `url_verification`
  is answered. `link_shared` is unfurled with a generic card naming the record only (no record
  content leaves the system). The dedup key is the hash of the signed bytes, so a redelivery is
  a duplicate and is never processed twice. Events naming a local record are linked when it
  exists (task, record, site, decision, meeting) and recorded unlinked otherwise, never lost.
- Interactions: public, form-encoded, v0-signed the same way. Shortcuts and block actions are
  captured in the log (`interaction:<callback or action>`) and acknowledged ephemerally through
  the response URL when it passes the public-address check. A `view_submission` modal with
  callback `slack_create_task` files its title as a record on the native workspace (deduped by
  view id); on the kind it is captured like any interaction.
- Slash commands: `POST /integrations/slack/commands`, form-encoded, v0-signed the same way.
  Settings carry `commands_enabled` (on unless turned off) and `command_name` (default `/alm`,
  the name registered in the Slack app; the pre-rename `/epm` still answers when the
  configured name is the default). The kind answers `help`/`status`/`ping` ephemerally in
  the response body and records every command once in the log (`command:<subcommand>`, dedup on
  the signed bytes). An enabled native workspace answers `create <title>` (files a register
  record, deduped by trigger id), `task <id>` and `assign <id>` as the linked system user only;
  an unlinked user is told to ask an admin to link them. Native workspaces (team, write-only
  bot token and signing secret, register and columns, enabled switch, verify/rotate/revoke/
  remove, link-user, post) are managed from the same Settings screen; no secret is ever shown.

## Decision link through the one framework

`decision_recorded` and `decision_approved` are catalogue events of the shared notify point,
with the dedup identity `decision_recorded:decision:<id>` (likewise approved), so one decision
posts once however many callers raise it. A trigger on `connect_meeting_decisions` queues one
`decision_recorded` row when the kind is enabled and the event is in `notify_on`. The committee
bridge raises `decision_approved` through the same notify point; there is no parallel Slack
path and no second dedup identity.

## Queue and scheduler

Queued outbound rows drain automatically: the API scheduler runs every minute once the kind is
enabled, as the signed `slack_dispatch` job. A failure requeues until 3 attempts, then stays
`failed` with its reason. The admin Send queued now button is only a retry shortcut.

## Permissions, RLS, reset

Settings, test, channels, OAuth start, dispatch and the log are System Admin only
(`admin.settings`, checked again inside the database doors). `slack_messages` is closed to
`pmis_app` by grants and by forced RLS (definer-only policy, guarded trigger) and is in the
closed-tables RLS test. Data reset: KEEP (configuration and message history are organisation
records). Public doors run only as their signed jobs (`slack_inbound`, `slack_oauth`,
`slack_dispatch`).

## Native Slack app (migration 4268 + 9310, contract 0.15.4268)

The FT-18 native app rides in the same carrier: a workspace registry (one row per Slack
team, bot token and signing secret encrypted, verify / rotate-before-persist / revoke),
Slack-user to system-user linking, task-link unfurl **as the linked user** (never as the
app, with Open and Assign-to-me actions), create-from-message into the workspace register
(deduped by team/channel/message), assign-to-me through `WorkflowService.claim`, and an
admin channel post. Tables `slack_workspaces`, `slack_user_links`, `slack_created_records`
are closed to `pmis_app` (grants + forced RLS, 9310), data-reset KEEP, and the secret
lookup by id proves `admin.settings` inside the database.

## One public door, two doors behind it

`POST /integrations/slack/events`, `POST /integrations/slack/interactions` and
`POST /integrations/slack/commands` are single
endpoints. A team with an enabled native workspace is handled by the native app (its
signing secret, its linked users); every other team goes to the channel-chat kind above
(its signing secret, the message log, the generic unfurl). The setup `url_verification`
challenge for an unregistered team is echoed only when the kind is not configured.
Unfurl, threads and actions from all three carriers survive: generic unfurl and thread
replies (kind), linked-user unfurl with Assign-to-me and create-from-message (native),
captured shortcuts/block actions (kind) and acted shortcuts/buttons (native).

## Relation to the other Slack carriers

- The Alerts > Outbound chat destination (N-094) is unchanged: it posts notification
  titles only to an incoming webhook. This kind is the full integration.
- #1812 is the surviving carrier: the kind above (migration 99959) plus OAuth, the
  connection test, the channel list, thread replies, interactions, generic unfurl, the
  decision events, dedup identity and the scheduler.
- #3883 carried the same kind (migration 9986, superseded: 9986 is kept by ai_cost_ledger
  in #4059), the Teams Graph completion (99986, already merged on main) and the channel
  chat registry guard (9896, merged in the same form as 9898). Its unique additions are
  absorbed here: the real-proof `test-connection` door (auth.test, or a real webhook test
  post, before activation), part-by-part secret entry with partial rotation, the delete
  (return-unconfigured) door, and the advisory-lock serialisation of the
  external-integrations test suites.
- #3148 is absorbed whole as the native app above; nothing of it is dropped.

## Acceptance

`apps/api/test/external-integrations-slack.test.ts` and `apps/api/test/slack.test.ts` (fake providers in-process, no real keys):
off refuses notify/OAuth, viewer refused, enabling names the missing channel/secret, bad secret
envelope refused, secret never returned, event outside `notify_on` refused, refused provider
URL recorded failed, a decision posts once, webhook-only test stated and recorded, channels
need a bot token, OAuth bad state 401 / refused code 422 / good code stores once / replay 422,
bot-token test passes with channel found, channel list, notify and thread reply sent, queued
decision drains through dispatch, inbound unsigned/bad/stale 401, challenge answered, signed
event once, interaction captured, and a recorded meeting decision queues exactly one row.
Operational acceptance with a customer's real Slack keys remains separate, after merge.
