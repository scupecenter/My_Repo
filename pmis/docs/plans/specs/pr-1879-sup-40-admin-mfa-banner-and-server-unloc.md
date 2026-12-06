# SUP-40: admin MFA banner and server unlock (decSM1 follow-up, migration 1852)

Spec note for PR #1879, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SUP-40: admin MFA banner and server unlock (decSM1 follow-up, migration 1852)
- Base branch: `main`
- Size: 10 files changed, 103 insertions(+), 2 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, db
- Migration: 1852_installer_unlock.sql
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
- en (0): none
- ar (0): none

## Tests added
- MFA banner (SUP-40) (`apps/web/src/components/mfaBanner.test.tsx`)
- a System Admin with two-factor off sees the banner with a link to My Profile (`apps/web/src/components/mfaBanner.test.tsx`)
- a user who is not a System Admin does not see the banner (`apps/web/src/components/mfaBanner.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1852_installer_unlock/migration.sql`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `db/sql/1852_installer_unlock.sql`
- `tools/install/reset-two-factor.sh`
Tests:
- `apps/web/src/components/mfaBanner.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-sup40-mfa-banner-unlock.md`
