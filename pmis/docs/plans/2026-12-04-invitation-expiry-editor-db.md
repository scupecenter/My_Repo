# Plan: invitation link lifetime editor (database, API, Settings)

Migration 5155 (mirror `db/sql/5155_invitation_expiry_editor.sql`, byte identical to the prisma migration), contract 0.15.5155. Renumbered from the earlier WIP branch (its number 2777 is not free in the current series; WIP commit bfe1e102c3 of feat/invitation-expiry is folded here in full). Renumbered 4151 to 5155 on 2026-12-05 (free range, no open head uses it).

1. `inv_hours()` patched in place to read the number shape and the `{hours, version}` shape.
2. `invitation_expiry_json()` reader and `admin_save_invitation_expiry()` writer (right `admin.settings`, reason, If-Match, one audit row with before and after).
3. Grants: owner `pmis_definer`, execute for `pmis_app` only.
4. API: `invitation-expiry.{schema,service,controller}.ts` under `apps/api/src/settings`, registered in `app.module.ts`. Read `admin.settings` view, write `admin.settings` edit, If-Match, strict zod body, then `admin_save_invitation_expiry`.
5. Contract: path `/settings/invitation-expiry`, schemas `InvitationExpiryInput` and `InvitationExpiry`, history line 0.15.5155; `web/src/api/schema.d.ts` updated by hand to match.
6. Web: hook `api/invitationExpiry.ts`, `pages/settings/InvitationExpiry.tsx`, Settings > Security section `invites`, search entry, EN and AR strings, mock handler and the real-API route list.
7. Tests: `apps/api/test/invitation-expiry.test.ts` (default, 403, 428, 412, 422 cases, audit, `inv_hours()` follows the setting) and `pages/settings/invitationExpiry.test.tsx`.
8. Docs: spec `docs/spec/invitation-expiry-editor.md`, HANDOVER row, Arabic changelog fragment, contract history line.
