# Company chat and video (AH-52, migration 8031)

Master row AH-52: "Company-mail/Outlook/chat integration (internal messaging: email, chat, video)". Email already exists (outbound email destinations, mail kinds). This slice adds the missing parts of chat and video. Plan approved by the owner side before the build.

## Chat destinations take any kind
- Before: a chat destination (Slack or Teams incoming webhook, migration 5066) could list `approval_due` and `sla_escalation` only.
- Now: any outbound kind. The CHECK `outbound_destinations_chat_events_chk` is replaced by "a chat destination lists at least one kind"; `admin_save_outbound_destination` is patched in place (the two-kind rule removed). Webhook and email destinations keep their rule (they do not list the two chat-only kinds). The kind CHECK of migration 612 and 8029 is not touched.
- Message: the notice title only (as before); falls back to the kind when a payload has no title. Host allow-list, masked URL and encrypted secret are unchanged.
- Web: the destination form shows all kinds for chat; webhook and email hide the two chat-only kinds.

## Video meeting link
- Setting `meetings.video_link` `{version, enabled, url}`, seeded OFF with an empty url. https only, up to 500 characters, no spaces. `{id}` in the url is replaced by the meeting record id (design choice, optional).
- Single door: `settings_guarded_keys` triggers (INSERT, UPDATE, DELETE) and the writer `admin_save_video_link`, System Admin only, reason, If-Match, audited `video_link_update`. Turning it on needs a link.
- Reader: `video_link_json()` (Settings, System Admin) and `meeting_video_link(record id)` (any signed-in user; null while off or when the record is not a meeting).
- API: `GET/PUT /settings/video-link`, `GET /meetings/{id}/video-link`. Web: Settings > Alerts > Video meeting link; a "Join video meeting" button on the meeting record, opened in a new tab with `noopener noreferrer`, https links only.
- Decision: the personal calendar feed is a public token URL that carries no links by design, so the video link is not put in it.

## Not in this slice
No Microsoft Graph or Outlook mailbox sync and no in-app chat: they need credentials and a new data store, and stay locked until activated by the owner.

## Tests
`apps/api/test/video-link-chat.test.ts` (DB), `apps/web/src/pages/settings/VideoLink.test.tsx`.
