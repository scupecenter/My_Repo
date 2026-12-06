# Plan: U-04 notification deliveries

1. Migration 4430 and mirror: table, triggers, push mark, admin read, data reset entry.
2. Push sender calls `notification_delivery_push_mark` before `push_mark`.
3. API: `GET /admin/notification-deliveries`, contract 0.15.4430, regenerate `schema.d.ts`.
4. Web: read-only card in Settings > Notifications, EN and AR text, hover hints.
5. Tests: web card test, source-text test of the migration and the push sender.
6. Rollout: nothing changes for people; the card is empty until new notifications exist.
