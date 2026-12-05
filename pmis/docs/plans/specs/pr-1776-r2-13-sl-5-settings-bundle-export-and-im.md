# R2-13/SL-5: settings bundle export and import with a diff before applying (m191)

Spec note for PR #1776, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: R2-13/SL-5: settings bundle export and import with a diff before applying (m191)
- Base branch: `main`
- Size: 11 files changed, 560 insertions(+), 1 deletion(-)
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
- bundle.title
- bundle.note
- bundle.export_title
- bundle.working
- bundle.export
- bundle.export_done
- bundle.export_skipped
- bundle.import_title
- bundle.choose
- bundle.unknown
- bundle.readonly
- bundle.no_changes
- bundle.diff_title
- bundle.before
- bundle.after
- bundle.reason_ph
- bundle.apply
- bundle.apply_note
- bundle.result_ok
- bundle.result_fail
- bundle.coverage_title
- bundle.excluded

## Strings added (key names)
- en (48): title, note, export_title, export, export_done, export_skipped, import_title, choose, working, bad_not_json, bad_not_bundle, unknown, readonly, no_changes, diff_title, before, after, reason_ph, apply, apply_note, result_ok, result_fail, coverage_title, excluded, label_notification_policy
- ar (48): title, note, export_title, export, export_done, export_skipped, import_title, choose, working, bad_not_json, bad_not_bundle, unknown, readonly, no_changes, diff_title, before, after, reason_ph, apply, apply_note, result_ok, result_fail, coverage_title, excluded, label_notification_policy

## Tests added
- settingsBundle catalogue (`apps/web/src/lib/settingsBundle.test.ts`)
- has unique keys, settings paths and picked value keys (`apps/web/src/lib/settingsBundle.test.ts`)
- never touches a security setting (`apps/web/src/lib/settingsBundle.test.ts`)
- pickValue (`apps/web/src/lib/settingsBundle.test.ts`)
- keeps only the value keys of a settings document (`apps/web/src/lib/settingsBundle.test.ts`)
- buildBundle / parseBundle (`apps/web/src/lib/settingsBundle.test.ts`)
- round-trips a bundle file (`apps/web/src/lib/settingsBundle.test.ts`)
- reports unknown setting keys and never carries them (`apps/web/src/lib/settingsBundle.test.ts`)
- rejects text that is not JSON and JSON that is not a bundle (`apps/web/src/lib/settingsBundle.test.ts`)
- diffValues (`apps/web/src/lib/settingsBundle.test.ts`)
- lists only the changed value keys, compared as JSON (`apps/web/src/lib/settingsBundle.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/settingsBundle.ts`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/SettingsBundle.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/web/src/lib/settingsBundle.test.ts`
Docs:
- `docs/changelog-fragments/2026-11-29-settings-bundle.md`
