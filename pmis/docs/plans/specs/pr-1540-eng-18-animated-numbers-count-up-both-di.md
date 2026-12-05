# ENG-18: animated numbers (count-up, both directions, Motion switch)

Spec note for PR #1540, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: ENG-18: animated numbers (count-up, both directions, Motion switch)
- Base branch: `main`
- Size: 41 files changed, 393 insertions(+), 96 deletions(-)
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
- motion.countup_note
- motion.countup_label

## Strings added (key names)
- en (2): countup_label, countup_note
- ar (2): countup_label, countup_note

## Tests added
- AnimatedNumber (`apps/web/src/components/AnimatedNumber.test.tsx`)
- starts at zero, ends on the real value, and says the final value to screen readers while moving (`apps/web/src/components/AnimatedNumber.test.tsx`)
- shows the value at once when the switch is off, for a missing value, and for a figure already counted on this load (`apps/web/src/components/AnimatedNumber.test.tsx`)
- counts down on a user change and jumps on a background change; money counts up on open only (`apps/web/src/components/AnimatedNumber.test.tsx`)
- AnimatedText and AnimatedMsg (`apps/web/src/components/AnimatedNumber.test.tsx`)
- keeps the words, the percent sign, the decimals, the grouping and the Arabic-Indic digits of a formatted figure (`apps/web/src/components/AnimatedNumber.test.tsx`)
- counts the numbers inside a translated sentence (`apps/web/src/components/AnimatedNumber.test.tsx`)

## Files
Code:
- `apps/web/src/components/AnimatedNumber.tsx`
- `apps/web/src/components/Sidebar.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/SiteSummaryStrip.tsx`
- `apps/web/src/components/TableStandard.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/countUp.ts`
- `apps/web/src/main.tsx`
- `apps/web/src/pages/Assignments.tsx`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/Dashboard.tsx`
- `apps/web/src/pages/Inbox.tsx`
- `apps/web/src/pages/Messages.tsx`
- `apps/web/src/pages/Profiles.tsx`
- `apps/web/src/pages/dashboardActivity.tsx`
- `apps/web/src/pages/dashboardApprovals.tsx`
- `apps/web/src/pages/dashboardBits.tsx`
- `apps/web/src/pages/dashboardChanges.tsx`
- `apps/web/src/pages/dashboardCharts.tsx`
- `apps/web/src/pages/dashboardCustomWidget.tsx`
- `apps/web/src/pages/dashboardFinance.tsx`
- `apps/web/src/pages/dashboardHubCards.tsx`
- `apps/web/src/pages/dashboardKpis.tsx`
- `apps/web/src/pages/dashboardL4.tsx`
- `apps/web/src/pages/dashboardOps.tsx`
- `apps/web/src/pages/dashboardPermits.tsx`
- `apps/web/src/pages/dashboardPhase.tsx`
- `apps/web/src/pages/dashboardQuality.tsx`
- `apps/web/src/pages/dashboardReadiness.tsx`
- `apps/web/src/pages/dashboardScorecard.tsx`
- `apps/web/src/pages/dashboardScurve.tsx`
- `apps/web/src/pages/dashboardStock.tsx`
- `apps/web/src/pages/library/Archive.tsx`
- `apps/web/src/pages/library/Media.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/settings/MotionSettings.tsx`
Tests:
- `apps/web/src/components/AnimatedNumber.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-animated-numbers.md`
- `docs/reference/relations-map.md`
- `docs/spec/count-up.md`
