# Contract payment and end reminders, group membership end date (R13, R14, WH-15)

Spec note for PR #1581, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
`docs/specs/ren-r13-r14-contract-and-end-reminders.md`.

## Summary
- Title: Contract payment and end reminders, group membership end date (R13, R14, WH-15)
- Base branch: `main`
- Size: 25 files changed
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 4731_contract_payment_end_reminders.sql (mirror `db/sql/4731_contract_payment_end_reminders.sql`, byte-identical), numbered above 4730 so it applies after 3032/3822 (`expiry_radar_notify`, patched in place to call `contract_and_end_reminders`) and after 4730 (`admin_set_expiry_radar`; the reminders door merges the two keys back over its whole-value save)
- Contract (`contracts/openapi.yaml`): version 0.15.4731, changed
- Strings: en and ar changed
- Grants: two documented EXECUTE grants to `pmis_app` — `idm_group_set_member_end(uuid, uuid, date, text)` and `admin_set_expiry_radar_reminders(jsonb, jsonb, text)`; no new table grant

## API routes added or changed
- PATCH /groups/:id/members/:userId (`apps/api/src/groups/groups.controller.ts`)
- GET/PUT /settings/expiry-radar gain `contract_payments` and `delegation_ends` (`apps/api/src/settings/settings-screens.service.ts`)

## Contract paths added
- patch operation `setGroupMemberEnd` on `/groups/{group_id}/members/{user_id}`
- `ExpiryRadarContractPayments` and `ExpiryRadarDelegationEnds` schemas; the two keys on the expiry-radar setting and input

## Schema models added
- none (`group_members.ends_on` column on the existing model)

## Settings keys referenced
- `expiry.radar` entries `contract_payments` and `delegation_ends`, both off by default

## Strings added (key names)
- en (12): ends_on, set_end, set_end_title, end_hint, end_saved, contract_payments, contract_payments_hint, delegation_ends, delegation_ends_hint, ends_roles, ends_delegations, ends_groups
- ar (12): ends_on, set_end, set_end_title, end_hint, end_saved, contract_payments, contract_payments_hint, delegation_ends, delegation_ends_hint, ends_roles, ends_delegations, ends_groups

## Tests added
- contract_and_end_reminders (`apps/api/test/contract-end-reminders.test.ts`)
- expiry-radar reminder sources (`apps/api/test/settings-screens-api.test.ts`)
- edits the contract-payment and end reminders (`apps/web/src/pages/settings/expiryRadar.test.tsx`)
- route list entry `PATCH /groups/:id/members/:userId` (`apps/web/src/pages/localSignIn.test.tsx`)

## Files
Code:
- `apps/api/prisma/migrations/4731_contract_payment_end_reminders/migration.sql`
- `apps/api/prisma/schema.prisma`
- `apps/api/src/groups/groups.controller.ts`
- `apps/api/src/groups/groups.service.ts`
- `apps/api/src/settings/settings-screens.service.ts`
- `apps/web/src/api/admin.ts`
- `apps/web/src/api/expiryRadar.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/Groups.tsx`
- `apps/web/src/pages/settings/ExpiryRadar.tsx`
- `contracts/openapi.yaml`
- `db/sql/4731_contract_payment_end_reminders.sql`
Tests:
- `apps/api/test/contract-end-reminders.test.ts`
- `apps/api/test/settings-screens-api.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/expiryRadar.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-r13-r14-contract-end-reminders.md`
- `docs/plans/2026-12-04-pr-1581-contract-payment-and-end-reminders-group.md`
- `docs/plans/specs/pr-1581-contract-payment-and-end-reminders-group.md`
- `docs/specs/ren-r13-r14-contract-and-end-reminders.md`
