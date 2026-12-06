# Who is working b3: Settings > Screens > Interface presence switch

Spec note for PR #1442, extracted from the diff against its base branch (`feat/who-working-b2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Who is working b3: Settings > Screens > Interface presence switch
- Base branch: `feat/who-working-b2`
- Size: 10 files changed, 160 insertions(+), 2 deletions(-)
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
- common.loading
- upresence.title
- upresence.note
- common.save
- common.cancel
- tstd.settings_read_only
- settings.audited

## Strings added (key names)
- en (4): title, note, registers, record
- ar (4): title, note, registers, record

## Tests added
- Who is working: the Settings > Screens switch turns the register avatars off and on (${locale}) (`apps/web/e2e/presence-settings.spec.ts`)
- Settings > Screens > Interface, the Who is working switch (`apps/web/src/pages/settings/presenceSettings.test.tsx`)
- shows both surfaces on by default and an admin saves a change with a reason and If-Match (`apps/web/src/pages/settings/presenceSettings.test.tsx`)
- a user without the right reads it only (`apps/web/src/pages/settings/presenceSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/PresenceSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
Tests:
- `apps/web/e2e/presence-settings.spec.ts`
- `apps/web/src/pages/settings/presenceSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-who-is-working-b3.md`
- `docs/reference/relations-map.md`
