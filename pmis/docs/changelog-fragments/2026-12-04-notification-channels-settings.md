## 2026-12-04 (added): Notification channel screens in Settings and in "My notifications"
**Added**
- A "Message channels" card in Settings > Alerts > Outbound: for each channel (WhatsApp, SMS, Telegram and the test channel) the status, key presence, and the counts of waiting, held, sent and failed messages in 24 hours and the last error.
- The channel setup dialog: on/off, sender, write-only provider key with an option to delete it, sending to the recipient (WhatsApp and SMS), attempt count and intervals, a default text and a text per notification type with a preview truncated at the channel limit.
- The destination form accepts the six types, a "Send test" button for channel destinations, and in the send log a channel column, a "held for quiet time" status and a "Retry" button for failures (with a reason, recorded in audit).
- In "My notifications" a "My phone" section to stop WhatsApp or SMS on your number, shown only when the organisation sends to the recipient through the channel.
**Notes**
- Everything is off by default. No new table, permission or role.
