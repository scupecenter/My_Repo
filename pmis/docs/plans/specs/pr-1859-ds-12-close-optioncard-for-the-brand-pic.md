# DS-12 close: OptionCard for the brand picker, accessible logo upload

Spec note for PR #1859, extracted from the diff against its base branch (`feat/ds12-option-rows`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: DS-12 close: OptionCard for the brand picker, accessible logo upload
- Base branch: `feat/ds12-option-rows`
- Size: 10 files changed, 116 insertions(+), 23 deletions(-)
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
- identity.default
- identity.in_force
- identity.logo_file
- identity.logo_replace
- identity.logo_upload

## Strings added (key names)
- en (1): logo_file
- ar (1): logo_file

## Tests added
- OptionCard (`apps/web/src/components/ui/optionrow.test.tsx`)
- mirrors the radio state into the ring and data-selected (`apps/web/src/components/ui/optionrow.test.tsx`)
- drops data-selected and the ring when unchecked and the pointer when disabled (`apps/web/src/components/ui/optionrow.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/ui/OptionRow.tsx`
- `apps/web/src/components/ui/index.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/Identity.tsx`
Tests:
- `apps/web/src/components/ui/optionrow.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ds12-identity-cards.md`
