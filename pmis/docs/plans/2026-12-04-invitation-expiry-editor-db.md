# Plan: invitation link lifetime editor, database slice

Migration 4151 (mirror `db/sql/4151_invitation_expiry_editor.sql`, byte identical to the prisma migration), contract 0.15.4151. Renumbered from the earlier WIP branch (its number 2777 is not free in the current series).

1. `inv_hours()` patched in place to read the number shape and the `{hours, version}` shape.
2. `invitation_expiry_json()` reader and `admin_save_invitation_expiry()` writer (right `admin.settings`, reason, If-Match, one audit row with before and after).
3. Grants: owner `pmis_definer`, execute for `pmis_app` only.
4. Docs: spec `docs/spec/invitation-expiry-editor.md`, HANDOVER row, Arabic changelog fragment, contract history line.

Next slices (not here): `GET/PUT /settings/invitation-expiry` in the API, the editor in Settings > Users, tests.
