## 2026-12-01 (Added): Notification delivery channels: WhatsApp, SMS messages and Telegram (migration 4038)
**Added**
- A new table for delivery channels (WhatsApp, SMS messages, Telegram, and a test channel). All channels are off by default and have no key, and nothing is sent or queued while the master switch or the channel is off.
- For each channel in Settings: enablement, the sender, message templates, the number of attempts, and retry intervals. The provider key is stored encrypted with the existing encryption mechanism and is not shown after saving nor appears in the audit log.
- New destinations of the types whatsapp, sms, telegram and mock are added to the existing outbound destinations. Destinations are at organisation level, with no personal numbers.
- Sending goes through a unified provider interface. A notification is deferred during its recipient's quiet hours or deferral, and mandatory types are not deferred. A temporary failure is retried according to the intervals and then marked "dead", a permanent failure is marked "dead" immediately, an admin can return a dead message to the queue, and there is a test message that passes through the same queue.
- The real adapters are written and tested on fake requests only and have not been tried with the providers, and activating them needs no new code.
**Open**
- The settings screen for these channels in a later PR.
