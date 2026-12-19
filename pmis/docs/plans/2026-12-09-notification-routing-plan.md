# Notification routing plan (AUTO-ACT-SMTP-VAPID-JOBS, 0.15.9496)

Owner decision needed (Ahmed). This is the "user plan" the master-list row asks for: where a notification actually goes once mail (SMTP) and push (VAPID + Firebase) are live. Until he answers, nothing changes: the bell is the only guaranteed channel, mail follows the per-kind setting `mail.notification_kinds`, and push wakes the browser with no content.

## Today (built and merged)

| Channel | What it carries | Who gets it | Switch |
| --- | --- | --- | --- |
| In-app bell | Full title + body + link | Everyone, per module and region visibility | Always on |
| Mail (SMTP) | Full text, per kind in `mail.notification_kinds` | People with a valid address; System Admin kinds for security | Off until SMTP is entered and switched on in Settings (12412, no server environment); per-kind list |
| Web push | A wake-up only: "you have something new", no text | Own browsers, per person opt-in (Profile) | Off until the VAPID keys are entered and switched on in Settings (12412); Firebase + Supabase are registration status only (9496) |

## The questions for Ahmed

1. **Which kinds also go by mail?** Proposal: only what a person must not miss when away from the system — task assignment, approval waiting on me, security alerts (admins), mail tests. Digests stay in-app.
2. **Which kinds also wake the browser?** Proposal: the same short list. The push carries no text either way; opening it lands in the inbox with its own filters.
3. **Quiet hours:** the M7 DND decision (per user, default OFF, 2026-12-08) already covers in-app quiet hours. Does the same quiet window hold back mail and push, or mail only?
4. **Who may change the routing:** System Admin only (today's doors), or a named delegate of `admin.settings`?
5. **Supabase role:** registration is a prerequisite for the later server-side data step (tokens, delivery receipts). Confirm the Supabase project is only infrastructure, never a second store of notification content.

## When answered

Each answer lands as a settings option (off by default, audited, EN+AR), the routing table moves from this plan into `docs/spec/`, and no server-side credentials step is needed: SMTP/VAPID are entered in Settings only.
