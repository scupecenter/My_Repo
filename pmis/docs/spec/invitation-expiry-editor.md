# Invitation link lifetime in Settings (database slice)

Source: audit gap on the settings row `invitations.expiry_hours` (migration 0091 read it, nothing wrote it through a checked door). This slice is the database door only. The Settings editor and the API route are the next slices.

## What the migration does
- `invitations.expiry_hours` was a raw number. It now also holds `{"hours": n, "version": v}`. `inv_hours()` is patched in place to read both shapes, so every stored row and every caller (`inv_expire_due`, the invite functions) works unchanged. A stored number reads as version 0.
- `invitation_expiry_json()` reads hours, version, who saved and when.
- `admin_save_invitation_expiry(hours, reason, version)` saves a whole number from 1 to 720. It needs the `admin.settings` edit right for all regions, a reason, and the current version (If-Match, `precondition_failed` on a stale one). It writes one audit row `invitation_expiry_update` with before and after.

## Checked on main
- `inv_hours()` text matches the patch anchor (migration 090). The patch fails loudly if the text ever differs.
- The helper functions it calls exist on main: `calc_require_admin`, `calc_require_reason`, `wf_err`, `reg_err_item`, `log_audit_write`, `app_actor`.

## Limits
- No table, no policy, no permission key, no new Settings key (the existing key changes shape). Two new SECURITY DEFINER functions owned by `pmis_definer`, execute granted to `pmis_app` only, revoked from PUBLIC. Held for the owner's yes before merge.
- Not in this PR: the API route, the Settings > Users editor, the contract schema. Tests ship with the API slice, because database tests run in CI only.
