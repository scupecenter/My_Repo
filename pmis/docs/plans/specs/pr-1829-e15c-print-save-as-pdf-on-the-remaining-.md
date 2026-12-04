# E15c: Print / Save as PDF on the remaining lists and views

Spec note for PR #1829, extracted from the diff against its base branch (`feat/print-warehouse-approvals`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: E15c: Print / Save as PDF on the remaining lists and views
- Base branch: `feat/print-warehouse-approvals`
- Size: 19 files changed, 168 insertions(+), 16 deletions(-)
- Class: Behavior-changing: touches apps/web
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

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
- Print / Save as PDF from the top bar (`apps/web/src/components/shellPrint.test.tsx`)
- prints the screen being shown with its title (`apps/web/src/components/shellPrint.test.tsx`)
- a screen with no title still prints, under the product name (`apps/web/src/components/shellPrint.test.tsx`)
- Print / Save as PDF rollout gaps (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- My Work prints the list (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- the Audit Log prints the view with its filters (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- the Security Log prints the view (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- the System Log prints the view (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- the Dashboard prints through the engine (head, filters, orientation) (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- Templates prints the list (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- the Library Archive prints the view (`apps/web/src/pages/printRolloutGaps.test.tsx`)
- Library Media prints the view (`apps/web/src/pages/printRolloutGaps.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/MyWork.tsx`
- `apps/web/src/pages/SecurityLog.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/Templates.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/logs/SystemLog.tsx`
Tests:
- `apps/web/src/components/shellPrint.test.tsx`
- `apps/web/src/pages/printRolloutGaps.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-print-rollout-gaps.md`
- `docs/changelog-fragments/2026-12-03-print-every-screen.md`
- `docs/customer/print-and-pdf.md`
- `docs/ops/print-and-pdf.md`
