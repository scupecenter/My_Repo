# Login card display settings (Item 13)

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Item 13 (modern login card) was built by #270 (card, language and theme switch, show/hide password, caps-lock hint, remember id, animation, announcement, default locale, support links, logo from identity settings). This PR adds the missing admin control, render only:

- Show or hide: remember-my-ID box (hidden = the ID is not remembered), language switch, light/dark switch, help line.
- Welcome title and subtitle, English and Arabic (empty = built-in text).
- Settings > Screens > Login page, same guarded door (rights, reason, step-up, If-Match, audit). Migration 0658 replaces three functions additively; a PUT body without the new keys keeps the stored values.
- No change to authentication, limits, sessions or any security setting. Hide, never delete.

## Done (verified 2026-12-09)

- Show/hide of the remember-ID box, language switch, theme switch and help line, with EN/AR welcome texts: migration 0658_login_card_display (mirror db/sql/657_login_card_display.sql).
- Settings > Screens > Login page behind the guarded door: apps/web/src/pages/settings/LoginPage.tsx and LoginScreenSettings.tsx.
- The card itself and its tests: apps/web/e2e/login-card.spec.ts.
