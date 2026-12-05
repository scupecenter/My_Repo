# feat(web): sidebar naming, sub-headings and distinct icons

Spec note for PR #1090, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: feat(web): sidebar naming, sub-headings and distinct icons
- Base branch: `main`
- Size: 15 files changed, 195 insertions(+), 112 deletions(-)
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
- en (32): title, widgets_note, change_days_note, all_hidden, settings_hint, group_work, group_data, finance_hub, data_hub, group_admin, my_work, group_registers, contractors, car_dispatcher, quality, issues, change_control, group_logs, group_registers_delivery, group_registers_qc, group_registers_governance, group_registers_resource, group_registers_custom, group_logs_activity, group_logs_security
- ar (23): title, widgets_note, all_hidden, group_work, finance_hub, my_work, group_registers, contractors, car_dispatcher, quality, issues, change_control, group_logs, group_registers_delivery, group_registers_qc, group_registers_governance, group_registers_resource, group_registers_custom, group_logs_activity, group_logs_security, group_logs_system, group_work_team, section_screens_finance-hub

## Tests added
- shows "System Log" in Admin, to a System Admin (`apps/web/src/pages/logs/systemLog.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `README_AR.md`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/icons.ts`
- `apps/web/src/lib/navLayout.ts`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
Tests:
- `apps/web/e2e/registers.spec.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/components/sidebar.test.tsx`
- `apps/web/src/pages/logs/systemLog.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-sidebar-naming.md`
