# Two-way inbound + SMPP (package 45, migration 999764)

Inside carrier #3887 (outbound stays package 16): WhatsApp replies,
commands and delivery statuses with X-Hub-Signature-256 verification,
Telegram updates with secret-token verification, SMS inbound behind its
sealed gateway secret, and a real SMPP 3.4 `bind_transceiver` client
(bind, enquire_link, deliver_sm, unbind; host resolved once, pinned,
loopback/link-local/metadata refused).

Activation-only: settings `notifications.inbound` OFF by default; every
channel secret is a sealed AES-256-GCM envelope in `inbound_secrets`
(write-only from the Settings screen, never in settings, never returned,
zero env). Enabling requires a successful real Test Connection (Telegram
`getMe`, WhatsApp Graph phone-number read, SMPP bind) whose fingerprint
matches the current config and sealed-secret set; any change invalidates
it. Full delete wipes config and every sealed secret back to OFF.

Commands ACK/DONE/STATUS/APPROVE/REJECT name a local ticket/permit/register
reference. Verified messages land in `inbound_messages` (deduplicated by
channel + provider message id, FK to the matched `register_records` row,
cursor-paginated admin list, DLQ after 3 failed decision attempts, events
to the one `automation_event_outbox`). Only a sender mapped in Settings
`sender_map` to a user may drive a command: ACK/DONE/STATUS apply on the
matched record; APPROVE/REJECT (only with `allow_inbound_decisions` on)
run the register's own `reg_transition_record` door as the mapped user, so
matrix eligibility, levels, step-up and projection stay the register's.
Unmapped, unmatched or refused commands are recorded with their reason,
never silently dropped and never applied.
