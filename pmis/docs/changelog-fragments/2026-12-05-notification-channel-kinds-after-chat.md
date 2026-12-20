## 2026-12-05 (Fixed): Unifying notification destination types after merging the "chat" destination
**Fixed**
- Migration 9668 returns the message channel types (WhatsApp, SMS, Telegram and the test channel) to the destination type list after migration 5066 (the "chat" destination for Slack and Microsoft Teams) replaced them with the list (webhook, email and chat) only.
- The list is now the full union: webhook, email, chat, whatsapp, sms, telegram and mock, in both the database constraint and the save function `admin_save_outbound_destination`.
**Notes**
- No new table, permission, role or grant; the function keeps its owner and its grants.
