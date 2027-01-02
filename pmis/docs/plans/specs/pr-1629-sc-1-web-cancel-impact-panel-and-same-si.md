# SC-1 web: cancel-impact panel and same-Site-ID restore warning (components)

Spec note for PR #1629, extracted from the diff against its base branch (`feat/site-cancel-flow`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: SC-1 web: cancel-impact panel and same-Site-ID restore warning (components)
- Base branch: `feat/site-cancel-flow`
- Size: 16 files changed, 405 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- en (20): duplicate_cancelled, title, lead, lead_site, none, tasks, issues, note, body, option_change, option_leave, change_button, ask_admin, new_code, saved, clash, stale, invalid, required, forbidden
- ar (20): duplicate_cancelled, title, lead, lead_site, none, tasks, issues, note, body, option_change, option_leave, change_button, ask_admin, new_code, saved, clash, stale, invalid, required, forbidden

## Tests added
- ${locale}: a Cancellation Change Control page loads and no warning shows before a Cancellation is opened (`apps/web/e2e/site-cancel-flow.spec.ts`)
- SC-1 flow (mock API) (`apps/web/src/components/siteCancelFlow.test.tsx`)
- ${locale}: the cancel-impact endpoint feeds the warning (`apps/web/src/components/siteCancelFlow.test.tsx`)
- ${locale}: change Site ID needs a reason, refuses a code an active site holds, then saves (`apps/web/src/components/siteCancelFlow.test.tsx`)
- the Change Site ID path needs a System Admin with sites.edit_site_code / administer (`apps/web/src/components/siteCancelFlow.test.tsx`)
- SC-1 warnings (`apps/web/src/components/siteCancelImpact.test.tsx`)
- ${locale}: counts per kind, registers with none left out, empty state (`apps/web/src/components/siteCancelImpact.test.tsx`)
- ${locale}: restore warning names both ways out; the button only with the permission (`apps/web/src/components/siteCancelImpact.test.tsx`)
- New site over the Site ID of a cancelled site (`apps/web/src/pages/newSiteCancelledCode.test.tsx`)
- ${locale}: the warning is shown, the draft is saved (`apps/web/src/pages/newSiteCancelledCode.test.tsx`)
- Upload rows (bulk, New sites template, Master creation) (`apps/web/src/pages/newSiteCancelledCode.test.tsx`)
- ${locale}: the duplicate_cancelled row warning is translated (`apps/web/src/pages/newSiteCancelledCode.test.tsx`)
- Cancellation approval warning (SC-1) (`apps/web/src/pages/siteCancelDrawer.test.tsx`)
- ${locale}: open work is shown for a Cancellation (`apps/web/src/pages/siteCancelDrawer.test.tsx`)
- no warning for another change type (`apps/web/src/pages/siteCancelDrawer.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/web/src/api/siteCancel.ts`
- `apps/web/src/components/ChangeSiteCodeDialog.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteCancelImpact.tsx`
- `apps/web/src/components/SiteIdRestoreWarning.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.qc.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/web/e2e/site-cancel-flow.spec.ts`
- `apps/web/src/components/siteCancelFlow.test.tsx`
- `apps/web/src/components/siteCancelImpact.test.tsx`
- `apps/web/src/pages/newSiteCancelledCode.test.tsx`
- `apps/web/src/pages/siteCancelDrawer.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-01-site-cancel-sc1-web.md`
