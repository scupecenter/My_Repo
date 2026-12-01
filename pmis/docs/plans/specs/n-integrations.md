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
- Map link: done (a `geo:` link on the site identity panel, #791).
- Slack and Teams: BUILT as a draft (migration 1703, contract 0.15.1822). A webhook destination gets a `format` (`signed`, `slack`, `teams`). A chat destination posts `{"text": "<product name>: <kind> - <title>"}` only: the product name (the `ui.product_name` setting, default PMIS), the notice kind and title, never the body, an amount, a recipient or a link. Same Settings page, same off-by-default switch, same notice kinds (the existing list), same audit and export lock, same address checks, 3 attempts. No new permission key.
  - The incoming-webhook URL is the credential. It is stored encrypted with the existing key (the destination id is the authenticated data), never returned (the list shows the host), and accepted only on the product's own hosts: `hooks.slack.com`; for Teams `*.webhook.office.com`, `outlook.office.com`, `*.logic.azure.com`, `*.api.powerplatform.com`; https, no credentials, no port.
  - The format cannot change after create. Rotating the URL is an edit with a new URL; an edit that keeps it sends the host back.
  - Not tested against a live Slack or Teams endpoint (no workspace here). Teams workflow hosts vary by tenant; if a legitimate host is refused it is one line to add to the list in `outbound.schema.ts`.
- SMS and calendars (Google, Outlook): still spec only, same as N-063 and N-087. They need a provider account (SMS: provider, sender id, cost per message) or an OAuth app per calendar provider with the consent, token store and conflict rule described above. Recommendation to the owner: SMS through one provider he names, limited to "approvals due" and "SLA breach"; calendar one-way first (already there as the .ics feed) and two-way only after the OAuth apps exist. Row stays open until those are chosen.

## Not decided by this spec (needs the owner)
Providers, costs, which notice kinds leave the app, the sync write-back rule, the email-in register and approver.
