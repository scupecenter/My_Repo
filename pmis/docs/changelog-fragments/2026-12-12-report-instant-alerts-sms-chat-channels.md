# Instant report alerts and the SMS / chat channels (C1-6)

- Instant (event-driven) report alerts with dwell, cooldown, mute and a per-recipient rate limit; every hit is logged apart from the scheduled delivery log; the live strip and the SSE feed show the open hits.
- SMS as a channel of the central notifications unit: explicit opt-in per number, short Arabic/English templates, a monthly cap per recipient, a delivery log with masked phones. Messages are queued for the provider adapter connected in Connect.
- Slack, Teams and WhatsApp as channels of the central notifications unit: each channel switched separately with its own stop switch, a test message before bulk use, a per-channel delivery log, and a failure in one channel never drops the others.

التنبيهات الفورية على التقارير، وقناة الرسائل النصية، وقنوات سلاك وتيمز وواتساب ضمن وحدة الإشعارات المركزية.
