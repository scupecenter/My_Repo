# Scheduled report delivery activation (DIRECT-ACT-46, migration 9994)

Scheduled reports gain a delivery section in the schedule form: one unified email/push recipient list, enable switch and format, a real test delivery with per-recipient results, a masked results log, scoped push-user search and audited delete of the delivery settings. The push secret stays sealed in the central notification settings.

Every scheduled and test delivery now closes its per-recipient results-log row with the real outcome (sent, failed with a fixed reason such as no push subscription, or skipped), and the new delivery routes pass through to the real server in the hybrid build.

Delivery now fails closed on the sealed central transport: an e-mail recipient is queued only when the sealed SMTP settings are switched on and complete and the central mail runtime is effective, and a push recipient is reported sent only when the sealed VAPID settings are likewise effective and a subscription exists. Off, incomplete, cleared or unsealable settings record a per-recipient failure (mail_not_activated / push_not_activated) instead of a silent success, and server-environment SMTP/VAPID values never activate scheduled delivery.
