# Two-way inbound + SMPP (package 45, migration 999764)

Inside carrier #3887 (outbound stays package 16): WhatsApp replies,
commands and delivery statuses with X-Hub-Signature-256 verification,
Telegram updates with secret-token verification, SMS inbound behind its
sealed gateway secret, and a real SMPP 3.4 `bind_transceiver` client
(bind, enquire_link, deliver_sm, unbind; host resolved once, pinned,
loopback/link-local/metadata refused; `smpp_tls` in Settings switches the
same pinned socket to TLS 1.2+ with the certificate verified against the
configured host name, never a silent fall-back to plain SMPP).

Activation-only: settings `notifications.inbound` OFF by default; every
channel secret map is one sealed envelope in the integration vault
(`intfw_connections` row `inbound_messaging`, migration 9991; write-only
from the Settings screen, never in settings, never returned, zero env, no
separate secrets table). Enabling requires a successful real Test Connection (Telegram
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

Review repairs (same carrier): the Test fingerprint binds to a SHA-256
digest of the vault envelope per secret name, so rotating a secret value invalidates the
test; a partially configured channel fails the test instead of hiding
beside another channel's ok; config + secret changes save through one
atomic door after the fingerprint check, so a refused enable leaves
nothing behind; `last_test` is written only by the test door. Telegram
commands come from the sending user in a private chat (edited, group and
bot messages never drive a command); WhatsApp payloads for another phone
number id are refused and delivery statuses are recorded replies, never
STATUS commands. A reference carried by two logical records is ambiguous
and refused; a conflicting sender mapping resolves to nobody and the
mapped user must be active. Provider redelivery retries a refused
decision (fresh record version) until the DLQ bound of 3 attempts; events
go through the one `automation_emit_event` door into
`automation_event_outbox`. SMPP `deliver_sm_resp` carries ESME_RSYSERR
when recording fails, `enquire_link` keepalive runs on the reconcile
tick, UCS2/Latin-1 `data_coding` and the `receipted_message_id` TLV are
parsed, and loopback is refused in every IPv6 spelling. Inbound
APPROVE/REJECT still pass `step_up=false` to `reg_transition_record`: a
final approval that requires step-up is refused and recorded, never
bypassed.

Union with current main (2026-12-27): outbound WhatsApp/Telegram/SMS
adapters and channel settings are package 16 and already merged
(`integrations/channels.ts`, OutboundChannelsCard), so the carrier's
duplicate outbound files are dropped; package 45 keeps inbound + SMPP
only. Secret entry is only through the inbound screen below (the catalog
entry lists/health-checks the same vault row; a framework-entered single
secret is not a secret map and fails closed as absent). The screen mounts
in the unified Integrations & Connectors tab
(Settings > Security > Integrations). Enabling requires a fresh (24h)
successful Test Connection; the fingerprint gate is also enforced at
every use door (WhatsApp verify/webhook, Telegram, SMS, SMPP bind), so
any later edit or secret rotation refuses inbound until retested.
Field mapping is configurable (`ref_fields`, custom fields included);
the conflict policy is refuse-as-ambiguous, never first-match. WhatsApp
button/interactive replies may drive commands; other media types are
recorded as replies naming their type. Full delete first drops the
Telegram webhook registration (pinned-https, best-effort), then wipes
config and every sealed secret; recorded inbound messages stay as the
read-only delivery history. SMPP rebind backs off exponentially
(60s doubling, 15-minute cap).

Surface sync: OpenAPI carries every inbound door; the Web screen (above)
shows the webhook callback paths to register on the public HTTPS address;
applied ACK/DONE/STATUS and APPROVE/REJECT land on the same register
record, so the Mobile inbox/approvals and the Report Center register
reports read the outcome with no second copy (declared as mobile/report
consumers in the settings registry); relations-map carries the
`inbound_messages` FKs. DB triggers guard the settings row (no plaintext
secret key, no enabling without a stored successful test) and recorded
messages (identity immutable, attempts monotonic, applied/dlq terminal).
Cursor pagination has no total cap: page size is bounded (50 on screen,
200 maximum) and `next_cursor` walks the whole history.
