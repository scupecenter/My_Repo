# Two-way inbound + SMPP (package 45, migration 999764)

Inside carrier #3887 (outbound stays package 16): WhatsApp replies,
commands and delivery statuses with X-Hub-Signature-256 verification,
Telegram updates with secret-token verification, SMS inbound, and local
SMPP PDU framing (bind/submit/deliver/enquire_link). Commands
ACK/DONE/STATUS/APPROVE/REJECT link to the local ticket/permit/register
reference; idempotency by provider message id through
`inbound_message_record` into audit + `automation_event_outbox`; settings
`notifications.inbound` OFF by default, sealed secrets, zero env.
