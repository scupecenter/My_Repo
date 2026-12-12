# 2026-12-12 — My notifications: a choice for every channel (migration 9630, contract 0.15.9630)
**Added**
- Profile > My notifications now lets each person choose, per notification type, every channel:
  in-app, e-mail, SMS, WhatsApp, Telegram, web push, webhook, chat and any channel the
  administrator added from settings (shown with its Arabic and English names). Before, only the
  bell and e-mail could be chosen per type.
- Mandatory types stay locked on for every channel. Quiet hours, snooze, digest and the
  whole-channel phone opt-out work exactly as before.
- Channels that deliver to the person (bell, e-mail, SMS/WhatsApp to their phone, web push)
  honour the choice; organisation destinations (Telegram, webhook, chat, added channels) stay
  under the administrator's matrix and are never blocked by one person's choice.
