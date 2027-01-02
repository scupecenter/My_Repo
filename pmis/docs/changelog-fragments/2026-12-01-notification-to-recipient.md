## 2026-12-01 (Added): Sending the notification to the recipient's number on WhatsApp and SMS (migration 4039)
**Decisions**
- The number is the phone number already registered in the user's profile, with no new field.
**Added**
- A "send to recipient" switch per channel (WhatsApp and SMS only) in the channel settings, off by default, with a reason and recorded in the audit.
- A per-person option to switch the channel off on their own number, saved by the person themselves with their current preferences.
- Anyone with no number, an invalid number, or who switched the channel off receives nothing. Quiet hours, deferral, templates and retries are as for destinations.
- The number is not stored in the message payload, the audit, or any response.
- No new endpoint and no change to permissions.
