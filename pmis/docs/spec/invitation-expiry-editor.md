# Invitation link lifetime in Settings (database, API and editor)

Source: audit gap on the settings row `invitations.expiry_hours` (migration 0091 read it, nothing wrote it through a checked door). This change adds the database door, the API route and the Settings editor.

## What the migration does
- `invitations.expiry_hours` was a raw number. It now also holds `{"hours": n, "version": v}`. `inv_hours()` is patched in place to read both shapes, so every stored row and every caller (`inv_expire_due`, the invite functions) works unchanged. A stored number reads as version 0.
- `invitation_expiry_json()` reads hours, version, who saved and when.
- `admin_save_invitation_expiry(hours, reason, version)` saves a whole number from 1 to 720. It needs the `admin.settings` edit right for all regions, a reason, and the current version (If-Match, `precondition_failed` on a stale one). It writes one audit row `invitation_expiry_update` with before and after.

## Checked on main
- `inv_hours()` text matches the patch anchor (migration 090). The patch fails loudly if the text ever differs.
- The helper functions it calls exist on main: `calc_require_admin`, `calc_require_reason`, `wf_err`, `reg_err_item`, `log_audit_write`, `app_actor`.

## API
- `GET /settings/invitation-expiry` needs `admin.settings` view and answers `{hours, version, updated_at, updated_by}` with the version as ETag (version 0 and 72 hours until the first save).
- `PUT /settings/invitation-expiry` needs `admin.settings` edit, `If-Match` (428 without, 412 when stale) and a strict body `{hours, reason}`: `hours` a whole number 1 to 720, `reason` at least 3 characters (422 `validation_failed` otherwise, extra keys refused). It calls `admin_save_invitation_expiry`, which checks the range and the right again.

## Settings editor
Settings > Security > Invitation links (`/admin/settings/security/invites`): a number field of 1 to 720 hours, the version, an unsaved-changes guard, and a save that asks for a reason and writes one audit row. A value outside the range disables the save. A caller without the right sees a read-only note. English and Arabic. Entry in Settings search and "where used".

## Effect
A change applies to invitations sent from then on. An invitation already sent keeps the end time it was created with.

## Limits
- No table, no policy, no permission key, no new Settings key (the existing key changes shape). Two new SECURITY DEFINER functions owned by `pmis_definer`, execute granted to `pmis_app` only, revoked from PUBLIC. Held for the owner's yes before merge.
- Tests: `apps/api/test/invitation-expiry.test.ts` (CI only, needs the database) and `apps/web/src/pages/settings/invitationExpiry.test.tsx`.
