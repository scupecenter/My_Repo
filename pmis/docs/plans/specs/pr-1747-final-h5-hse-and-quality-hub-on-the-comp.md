# FINAL-H5: HSE and quality hub on the company page (re-land of #1140 on #1745)

Spec note for PR #1747, extracted from the diff against its base branch (`build/contractor-hub-reland`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FINAL-H5: HSE and quality hub on the company page (re-land of #1140 on #1745)
- Base branch: `build/contractor-hub-reland`
- Size: 23 files changed, 503 insertions(+), 8 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1769_hse_hub.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- common.loading
- hss.widgets_title
- hss.widgets_note
- hss.keys_title
- hss.keys_note
- hss.warn_title
- hss.warn_note
- tstd.settings_updated
- common.save
- common.cancel
- tstd.settings_read_only
- hss.title
- settings.audited

## Strings added (key names)
- en (1): section_screens_hse-hub
- ar (1): section_screens_hse-hub

## Tests added
- the HSE hub follows its settings (${c.locale}, ${c.w}px) (`apps/web/e2e/hse-hub.spec.ts`)
- HSE and quality hub (`apps/web/src/pages/hseHub.test.tsx`)
- shows every card from the definition, with the counts of the keys set in Settings (`apps/web/src/pages/hseHub.test.tsx`)
- Settings hides a card, changes the register keys and the warning level, with a reason (`apps/web/src/pages/hseHub.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1769_hse_hub/migration.sql`
- `apps/web/src/api/hseHub.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/HseHub.tsx`
- `apps/web/src/components/HubWidget.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/settings/HseHubSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1769_hse_hub.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/hse-hub.spec.ts`
- `apps/web/src/pages/hseHub.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-hse-quality-hub.md`
- `docs/customer/README.md`
- `docs/customer/hse-quality-hub.md`
- `docs/reference/relations-map.md`
