# feat(web): dismissible admin banner to turn on MFA

Spec note for PR #1356, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): dismissible admin banner to turn on MFA
- Base branch: `main`
- Size: 6 files changed, 73 insertions(+)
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
- en (4): title, body, cta, dismiss
- ar (4): title, body, cta, dismiss

## Tests added
- MfaBanner (`apps/web/src/components/MfaBanner.test.tsx`)
- shows for an admin with two-factor off, linking to the profile (`apps/web/src/components/MfaBanner.test.tsx`)
- is hidden when two-factor is on, unknown, or the user is not an admin (`apps/web/src/components/MfaBanner.test.tsx`)
- can be dismissed and stays dismissed for that user only (`apps/web/src/components/MfaBanner.test.tsx`)

## Files
Code:
- `apps/web/src/components/MfaBanner.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
Tests:
- `apps/web/src/components/MfaBanner.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-admin-mfa-banner.md`
