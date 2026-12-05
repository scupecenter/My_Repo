# UX-13 p4: display toggles in the appearance frame (migration 1403)

Spec note for PR #1374, extracted from the diff against its base branch (`feat/ux13-p3-record-memory`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-13 p4: display toggles in the appearance frame (migration 1403)
- Base branch: `feat/ux13-p3-record-memory`
- Size: 25 files changed, 540 insertions(+), 32 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1403_ui_prefs_toggles.sql
- Contract (`contracts/openapi.yaml`): changed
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
- en (13): settings_mode, celebrate, swipe, availability, role_meaning, profile_preview, copy_link, skip_link, peek_keys, filter_folders, table_options, on, off
- ar (13): settings_mode, celebrate, swipe, availability, role_meaning, profile_preview, copy_link, skip_link, peek_keys, filter_folders, table_options, on, off

## Tests added
- display toggles: in the options, on by default, chosen personally, validated (`apps/api/test/ui-identity.test.ts`)
- TogglesSync (UX-13 phase 4) (`apps/web/src/components/TogglesSync.test.tsx`)
- never moves the unscoped legacy browser switches to the profile on its own (cross-user safety) (`apps/web/src/components/TogglesSync.test.tsx`)
- sends only the switch the person actually flips (`apps/web/src/components/TogglesSync.test.tsx`)
- precedence: the saved server value wins over the browser key, the browser key wins over the default (`apps/web/src/components/TogglesSync.test.tsx`)
- an administrator lock (403) drops the change silently: no crash, the effective value wins, nothing local is removed (`apps/web/src/components/TogglesSync.test.tsx`)
- a failed profile request keeps the legacy keys and permits a retry on the next load (`apps/web/src/components/TogglesSync.test.tsx`)
- UX-13 phase 4: display toggles in the appearance frame (`apps/web/src/lib/toggles.test.ts`)
- is on by default, and the server value (cached appearance) wins over the old browser key (`apps/web/src/lib/toggles.test.ts`)
- a change applies at once, keeps the old key as fallback and is pushed to the profile (`apps/web/src/lib/toggles.test.ts`)
- lists only the switches this browser holds as off (`apps/web/src/lib/toggles.test.ts`)

## Files
Code:
- `apps/api/prisma/migrations/1403_ui_prefs_toggles/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/TogglesSync.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/lib/availability.ts`
- `apps/web/src/lib/celebrate.ts`
- `apps/web/src/lib/profilePreview.ts`
- `apps/web/src/lib/roleMeaning.ts`
- `apps/web/src/lib/swipe.ts`
- `apps/web/src/lib/toggles.ts`
- `apps/web/src/lib/uiExtras.ts`
- `apps/web/src/pages/Profile.tsx`
- `contracts/openapi.yaml`
- `db/sql/1403_ui_prefs_toggles.sql`
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/components/TogglesSync.test.tsx`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/lib/toggles.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-ux13-p4-ui-toggles.md`
- `docs/specs/browser-to-server-storage.md`
