# Companies K2b: the status and the status-change line on the company page

Spec note for PR #1763, extracted from the diff against its base branch (`m155`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Companies K2b: the status and the status-change line on the company page
- Base branch: `m155`
- Size: 13 files changed, 119 insertions(+), 9 deletions(-)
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
- en (0): none
- ar (0): none

## Tests added
- shows the status and the line of status changes on the overview (`apps/web/src/pages/companyPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/registers.ts`
- `apps/web/src/components/CompanyStatusHistory.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.registers.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/CompanyPage.tsx`
Tests:
- `apps/web/src/pages/companyPage.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-company-status-history.md`
- `docs/customer/company-status-history.md`
