# Who is working b2: register editor avatars, hover cards, Go to location, drawer Away chips

Spec note for PR #1441, extracted from the diff against its base branch (`feat/who-working-b1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Who is working b2: register editor avatars, hover cards, Go to location, drawer Away chips
- Base branch: `feat/who-working-b1`
- Size: 18 files changed, 253 insertions(+), 12 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (6): editing_join, who_working, field_record, field_since, away, open_record
- ar (6): editing_join, who_working, field_record, field_since, away, open_record

## Tests added
- who is working roster (${c.suffix}) (`apps/web/e2e/presence-roster.spec.ts`)
- Who is working: the register roster (0.15.1372) (`apps/web/src/components/registerPresence.test.tsx`)
- shows the editors of the register as avatars; a click opens their record and the drawer marks an idle editor Away (`apps/web/src/components/registerPresence.test.tsx`)
- never lists the caller themself (`apps/web/src/components/registerPresence.test.tsx`)
- has the same new presence keys in English and Arabic (`apps/web/src/components/registerPresence.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/presence.ts`
- `apps/web/src/api/presenceUi.ts`
- `apps/web/src/components/EditingNotice.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RegisterPresence.tsx`
- `apps/web/src/components/RegisterViews.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.presence.ts`
- `apps/web/src/pages/Register.tsx`
Tests:
- `apps/web/e2e/presence-roster.spec.ts`
- `apps/web/src/components/registerPresence.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-who-is-working-b2.md`
- `docs/customer/README.md`
- `docs/customer/who-is-working.md`
- `docs/reference/relations-map.md`
