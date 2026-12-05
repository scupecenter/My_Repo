# feat(templates): shared templates list in Settings and Copy to my templates (item 26)

Spec note for PR #1910, extracted from the diff against its base branch (`feat/eng9b-shared-templates`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(templates): shared templates list in Settings and Copy to my templates (item 26)
- Base branch: `feat/eng9b-shared-templates`
- Size: 8 files changed, 126 insertions(+), 4 deletions(-)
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
- en (10): hide_hint, admin_register, admin_none, rename, renamed, rename_hint, hide, copy_to_mine, copy_to_mine_hint, copied
- ar (10): hide_hint, admin_register, admin_none, rename, renamed, rename_hint, hide, copy_to_mine, copy_to_mine_hint, copied

## Tests added
- item 26: shared templates list in Settings (`apps/web/src/components/sharedTemplatesAdmin.test.tsx`)
- an administrator renames and hides a shared template with a reason (`apps/web/src/components/sharedTemplatesAdmin.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/RecordTemplateBar.tsx`
- `apps/web/src/components/SharedTemplatesAdmin.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
Tests:
- `apps/web/src/components/sharedTemplatesAdmin.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-04-pr1910-eng-26.md`
