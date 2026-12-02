# Plan: gap 17 notification context line

1. Migration 4134 and mirror: ui.features section and helper.
2. API: `NotificationsService.contexts()` adds `context` and `context_ar` when the switch is on.
3. Contract: `UiNotificationContext`, Notification fields, Versions 0.15.4134; regenerate `schema.d.ts`.
4. Web: Interface settings switch, bell panel line, EN and AR text, mock validation.
5. Tests: settings test, source test.
6. Rollout: EXECUTE on one helper to pmis_app; off by default changes nothing.
