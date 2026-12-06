# Settings redesign: confirmation choices on the server, migration 1621 (rebuild of #1362)

Spec note for PR #1668, extracted from the diff against its base branch (`settings-ui/interface-confirmations`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings redesign: confirmation choices on the server, migration 1621 (rebuild of #1362)
- Base branch: `settings-ui/interface-confirmations`
- Size: 16 files changed, 192 insertions(+), 44 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1623_confirmation_prefs.sql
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
- en (2): settings_mode, show_confirmations
- ar (2): settings_mode, show_confirmations

## Tests added
- show_confirmations and confirm_countdown: in the options, defaulted, chosen personally, validated, defaulted by the organization (`apps/api/test/ui-identity.test.ts`)
- ConfirmationsCard (server profile) (`apps/web/src/components/confirmationsCard.test.tsx`)
- defaults: on, 5 seconds, no changed badge (`apps/web/src/components/confirmationsCard.test.tsx`)
- turning confirmations off is saved to the profile, shows the badge, and reset puts it back (`apps/web/src/components/confirmationsCard.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/1623_confirmation_prefs/migration.sql`
- `apps/api/src/settings/ui-prefs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/ConfirmationsCard.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/lib/confirmPrefs.ts`
- `apps/web/src/pages/Profile.tsx`
- `contracts/openapi.yaml`
- `db/sql/1623_confirmation_prefs.sql`
Tests:
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/components/confirmationsCard.test.tsx`
- `apps/web/src/lib/appearance.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-server-prefs.md`
- `docs/changelog-fragments/2026-11-30-settings-ui-shared-components.md`
