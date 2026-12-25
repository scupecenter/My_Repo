# Spec: calendar sync and overlay, notification channels, email-in, connectors (N-087, N-063, N-064, N-094)

Status: DRAFT SPEC, no code. Requested via Main (N list, 2026-11-29). Status checked first: all NOT DONE on main except the personal .ics feed (#520, one-way) and the webhook and email-out channels (#496, #563). These items need outside accounts and secrets, so this spec fixes the design and lists what the owner must decide. Nothing here is built until those answers arrive. Rules that apply to all four: provider keys and tokens only through the vault (never in settings, logs, chat or repo); every channel is off until an admin turns it on and gives a key; no permission, role or default change; every send is audited; no personal data beyond what the message needs; nothing public.

## N-087 Calendar: two-way sync and team overlay
- Today: the one-way personal feed (`GET /me/tasks.ics`, #520) and the in-app calendars (My Work, Sites, Register) on the shared CalendarGrid.
- Team overlay per region (no outside account): a toggle on the Sites calendar that shows the tasks of the caller's own regions (row security already limits them), coloured by person. Safe to build first.
- Two-way sync (Google, Outlook): needs an OAuth app per provider (client id and secret in the vault), a per-user consent screen, a token store (encrypted, vault), and a conflict rule. Proposed safest rule: the system is the source of truth; an edit made in the outside calendar is shown to the user as a suggested date change and applied only after they confirm in the app. Questions: which provider first (Google or Outlook), and may a change made outside move a date after the user confirms, or must it never write back?

## N-063 Notification channels (WhatsApp, SMS, Telegram) and per-record snooze
- Today: in-app, email (opt-in kinds) and webhooks. The notification policy and the outbound settings exist.
- Design: a channel is a row in Settings > Notifications > Outbound with a provider, a sender id and a vault key. A user opts in per channel with a verified phone (a code sent to it). Messages carry the same text as the in-app notice, never an amount or an attachment. Quiet hours and a per-record snooze (mute one record's notices for N days) are kept in the user's own preferences.
- Questions: which provider and country sender (cost per message is the owner's), and which kinds may leave the app (suggestion: only approvals due and SLA breach).

## N-064 Email-in: create a record or a comment by email
- Design: one inbound address per workspace; a message is accepted only from an allowed sender list (exact addresses, set by an admin), must pass SPF and DKIM, and creates a comment on a record named in the subject (record id) or a draft record in a chosen register; a draft needs a person's approval like any entry. Attachments go through the existing virus scan. Rejected mail is logged, not answered.
- Security review needed before build: sender trust (spoofing), reply loops, size limits. Question: which register may receive a draft, and who approves it.

## N-094 Connectors: Slack and Teams, SMS, calendars, map link
- Map link: done in this PR (a `geo:` link on the site identity panel).
- Slack and Teams: built in this PR as the destination kind `chat` of the outbound engine (contract 0.15.2785, migration 5066). Safest default, as released by the owner: the URL of the incoming webhook is stored encrypted (the URL is the secret; same key and authenticated data as a webhook secret) and the list shows only the host. Hosts accepted: hooks.slack.com, *.webhook.office.com, *.logic.azure.com, *.environment.api.powerplatform.com. Notice kinds: `approval_due` and `sla_escalation` only (the database refuses any other kind on a chat destination, and no other destination kind may list them). The message is `{text: <in-app notice title>}`: no link, id or body. Same switch, export lock, queue, retries, delivery log and audit as #496. No table, permission key, role or grant change. Each destination also shows a `format` (`signed` for a webhook or email, `slack` or `teams` for chat), worked out from the URL host (no column, no migration); an optional `format` on create is checked against the host and cannot change after create. This replaces the PR #1812 draft (migration 1703, a stored `format` column), which was dropped for this one.
- Still open for the owner: other notice kinds, per-channel routing, a link in the message.
- SMS and calendars: not built; as N-063 and N-087.

## Not decided by this spec (needs the owner)
Providers, costs, which notice kinds leave the app, the sync write-back rule, the email-in register and approver.
