# DS-4 stage 5: daily plan, bell, batch review and studio add on Tabs

Spec note for PR #2198, written from the diff of its own commits (not already on main or on its base branch `feat/ds4-stage4-tabs`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: DS-4 stage 5: daily plan, bell, batch review and studio add on Tabs
- Head branch: `feat/ds4-stage5-tabs`; base branch: `feat/ds4-stage4-tabs`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Own commits: 5
  - c3575e7d31 DS-4 stage 5: daily plan, notification bell, batch review and studio add use Tabs
  - 969ccb586d i18n: drop the earlier duplicate JSON key entries (the last one already wins at runtime, no text changes)
  - fc3e3f3743 fix: repair union-merge parse errors (AlertRules, DataHubSettings, ExportSchedules, PageHeader): 3-way re-merge, both sides kept
  - 458dececd6 fix: drop duplicate imports
  - e2bec50fea fix(web): drop the pre-Tabs tablist duplicate; route review tab in the Tabs content line

## Files
API:
- none

Web:
- `apps/web/src/components/BatchReview.tsx`
- `apps/web/src/components/NotificationPanel.tsx`
- `apps/web/src/components/PageHeader.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/pages/DailyPlan.tsx`
- `apps/web/src/pages/TemplateMapping.tsx`
- `apps/web/src/pages/settings/AlertRules.tsx`
- `apps/web/src/pages/settings/DataHubSettings.tsx`
- `apps/web/src/pages/settings/ExportSchedules.tsx`
- `apps/web/src/pages/settings/studio/StudioAdd.tsx`

Database:
- none

Tests:
- none

Docs:
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-ds4-tabs-2.md`

Other:
- none

## Not done
- Anything not listed in the files above. No behaviour beyond the diff is specified here.
- Open questions the PR does not settle are for the owner to add under this heading.
