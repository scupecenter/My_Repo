# WH-26: Settings, Registers, Shared templates screen

Spec note for PR #1599, extracted from the diff against its base branch (`feat/eng9b-shared-templates`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: WH-26: Settings, Registers, Shared templates screen
- Base branch: `feat/eng9b-shared-templates`
- Size: 10 files changed, 287 insertions(+), 3 deletions(-)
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
- admin.settings

## Strings added (key names)
- en (16): section_registers_shared-tpl, hint, off, pick_register, shared, shared_empty, mine, mine_empty, copy_tip, rename_tip, hide_tip, share_tip, rename_title, rename_name, hide_title, share_title
- ar (16): section_registers_shared-tpl, hint, off, pick_register, shared, shared_empty, mine, mine_empty, copy_tip, rename_tip, hide_tip, share_tip, rename_title, rename_name, hide_title, share_title

## Tests added
- Settings, shared templates (`apps/web/src/pages/settings/sharedTemplatesSettings.test.tsx`)
- lists shared and my templates for the picked register and copies a shared one to mine (`apps/web/src/pages/settings/sharedTemplatesSettings.test.tsx`)
- shares one of my templates with a reason (`apps/web/src/pages/settings/sharedTemplatesSettings.test.tsx`)
- renames and hides a shared template, each with a reason (`apps/web/src/pages/settings/sharedTemplatesSettings.test.tsx`)

## Files
Code:
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/icons.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SharedTemplatesSettings.tsx`
Tests:
- `apps/web/src/pages/settings/sharedTemplatesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-shared-templates-settings.md`
- `docs/ops/record-templates.md`
- `docs/reference/relations-map.md`
