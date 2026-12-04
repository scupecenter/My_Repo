# SL-2 rollout 2: PageBarSlot + 11 more Settings screens use the shell bar (stacked on #1760)

Spec note for PR #1762, extracted from the diff against its base branch (`feat/sl2-rollout-1`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SL-2 rollout 2: PageBarSlot + 11 more Settings screens use the shell bar (stacked on #1760)
- Base branch: `feat/sl2-rollout-1`
- Size: 12 files changed, 80 insertions(+), 8 deletions(-)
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
- common.save

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `apps/web/src/pages/settings/CompanyScoreSettings.tsx`
- `apps/web/src/pages/settings/ContractorPerfThresholds.tsx`
- `apps/web/src/pages/settings/ContractorRules.tsx`
- `apps/web/src/pages/settings/MailKinds.tsx`
- `apps/web/src/pages/settings/MailPolicy.tsx`
- `apps/web/src/pages/settings/MediaGeoSettings.tsx`
- `apps/web/src/pages/settings/MediaSettings.tsx`
- `apps/web/src/pages/settings/Retention.tsx`
- `apps/web/src/pages/settings/SettingsShell.tsx`
Tests:
- none
Docs:
- `docs/changelog-fragments/2026-12-04-pr1762-sl-2.md`
