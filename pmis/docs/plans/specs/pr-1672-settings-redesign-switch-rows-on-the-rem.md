# Settings redesign: switch rows on the remaining tabs (rebuild of #1392)

Spec note for PR #1672, extracted from the diff against its base branch (`sr/alerts-tab`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Settings redesign: switch rows on the remaining tabs (rebuild of #1392)
- Base branch: `sr/alerts-tab`
- Size: 19 files changed, 47 insertions(+), 55 deletions(-)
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
- cal.tentative
- custreg.site_scoped
- custreg.multiple
- docs.lib.mandatory
- docs.lib.active
- docs.lib.expiry
- docs.lib.camera_only
- docs.lib.blocks_send
- docs.lib.show_inactive
- marks.signature
- marks.stamp
- identity.allow
- identity.allow_on
- identity.allow_off
- identity.logo_login
- identity.logo_favicon
- lists.active
- seq.col_active
- pm.active
- structp.notify_approvers
- structp.notify_proposer
- training.on
- training.on_note

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- none

## Files
Code:
- `apps/web/src/pages/settings/Calendar.tsx`
- `apps/web/src/pages/settings/CustomRegisters.tsx`
- `apps/web/src/pages/settings/DeriveRules.tsx`
- `apps/web/src/pages/settings/DocumentLibrary.tsx`
- `apps/web/src/pages/settings/DocumentMarksSettings.tsx`
- `apps/web/src/pages/settings/GecolOrderWarnings.tsx`
- `apps/web/src/pages/settings/Identity.tsx`
- `apps/web/src/pages/settings/Imports.tsx`
- `apps/web/src/pages/settings/LinkTriggers.tsx`
- `apps/web/src/pages/settings/Lists.tsx`
- `apps/web/src/pages/settings/LoginScreenSettings.tsx`
- `apps/web/src/pages/settings/NumberSequences.tsx`
- `apps/web/src/pages/settings/PmSchedulesSettings.tsx`
- `apps/web/src/pages/settings/StructurePolicyCard.tsx`
- `apps/web/src/pages/settings/TrainingMode.tsx`
Tests:
- `apps/web/src/pages/p4c.test.tsx`
- `apps/web/src/pages/settings/LinkTriggers.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-30-settings-ui-other-tabs.md`
- `docs/reference/settings-ui-coverage.md`
