# SET-DEEP-7: the branding image size in Settings

Settings deep review item 7. Migration 1633 (mirror `db/sql/1633_branding_image_limit.sql`), contract 0.15.1633.

## Goal

The workspace logo and the sign-in background images were capped at 256 KiB by numbers in the code and the database. The cap becomes the operational
limit `branding.image_max_kb` in Settings > Security > Limits, default 256, the number the code used before.

## Shape

- One key `branding.image_max_kb` in `ops_limits_catalogue()` (group `media`, the new unit `kilobytes`, default 256, range 32 to 2048), patched in
  place, anchored, idempotent (the pattern of 0563, 0571 and 0531). The write door stays `admin_set_ops_limits`: System Admin only, a reason, a step-up,
  If-Match, audited `ops_limits_update`. No new table, grant or permission.
- The `ui_assets.bytes` constraint becomes the hard ceiling of the store (2048 KiB, the catalogue maximum); the setting governs inside the range. The
  audited door `admin_put_ui_asset` reads `ops_limit('branding.image_max_kb')` and its message names the limit in force (patched in place, idempotent).
- The upload interceptors accept up to the hard ceiling (`UI_LOGO_MAX_BYTES`, now 2097152, shared by both controllers); the login-page service checks the
  setting before the door and answers 422 with the limit in force. The logo upload keeps its existing shape (the door checks it, as before).
- The API reads the value through the 30-second ops-limits cache, so a change applies within 30 seconds.
- The workspace-logo note in Settings no longer names a number; it points to Settings > Security > Limits. Mocks, EN/AR labels and the unit follow the
  existing limit keys.

## Out of scope

Other upload caps (documents, media, templates keep their own numbers), and showing the live value on the branding pages.
