# FR-12 slice 2 batch 10: group headers in the table kit; notification matrix, score ranking, company onboarding and scope mismatch on the shared table

Spec note for PR #1373, extracted from the diff against its base branch (`feat/fr12-tablekit-9`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-12 slice 2 batch 10: group headers in the table kit; notification matrix, score ranking, company onboarding and scope mismatch on the shared table
- Base branch: `feat/fr12-tablekit-9`
- Size: 7 files changed, 145 insertions(+), 100 deletions(-)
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
- np.type
- np.locked
- np.admins_only
- common.yes
- common.no
- tstd.empty

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- Shared table, batch 10 (`apps/web/src/pages/settingsTable10.test.tsx`)
- shows the notification policy matrix as grouped table rows (`apps/web/src/pages/settingsTable10.test.tsx`)
- lists the company score ranking as table rows (`apps/web/src/pages/settingsTable10.test.tsx`)
- lists the onboarding companies as table rows with the pick column (`apps/web/src/pages/settingsTable10.test.tsx`)
- lists the scope mismatch rows on the shared table (`apps/web/src/pages/settingsTable10.test.tsx`)

## Files
Code:
- `apps/web/src/components/StandardTable.tsx`
- `apps/web/src/pages/CompaniesOnboarding.tsx`
- `apps/web/src/pages/CompanyScoreRanking.tsx`
- `apps/web/src/pages/ContractorsReports.tsx`
- `apps/web/src/pages/settings/Notifications.tsx`
Tests:
- `apps/web/src/pages/settingsTable10.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-03-fr12-batch-10.md`
