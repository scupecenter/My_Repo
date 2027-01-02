# Login screen settings (N-104 to N-107, banner of N-095)

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `pmis/HANDOVER.md` for current behavior.

## Done (verified 2026-12-09)

## What it does
Extends Settings, Screens, Login page. Render only: nothing here touches how a person signs in.
- Layout: one column (card only) or two columns (card plus an information panel, at the start or the end). On a phone the panel is hidden.
- Panel: title, text and up to 4 points, in English and Arabic. Empty fields keep the built-in text.
- Background: the animated graphic, or up to 6 images shown one after another, with a change effect (fade, slide, zoom), seconds per image (3 to 60), an overlay colour from the accent palette and a strength (0 to 80). With reduced motion the first image stays still.
- Frozen notice: a message before the card with an optional "until" time and contact link. "Continue to sign in" is always there, so nobody is blocked. The text is the existing announcement, or a default.
- Preview: the unsaved draft on a desktop or a phone width, light or dark, English or Arabic. Saves nothing.
- Reset: puts the screen fields back to the defaults through the normal save, with a reason.

## Reused
- The setting ui.login_page and admin_set_login_page (reason, step-up, If-Match, audit). Keys are added, none removed.
- The image store ui_assets (keys login_bg_1 to login_bg_6) with admin_put_ui_asset and admin_set_ui_asset_enabled. Hide never deletes. 256 KiB, PNG, JPEG, WebP or SVG.
- The public door GET /settings/login-page/public carries the new fields. The image bytes are public only while Images is the chosen background.

## Rights
A System Admin or an all-regions settings delegate, with a reason and a step-up. No permission widened.

## Tests
Web (LoginPage settings, Login screen), API (login-page.test.ts), Playwright login-screen.spec.ts (EN, AR, 390px phone).
