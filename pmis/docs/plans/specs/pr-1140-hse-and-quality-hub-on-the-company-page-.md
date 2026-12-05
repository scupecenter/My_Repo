# HSE and quality hub on the company page, set in Settings

Spec note for PR #1140, extracted from the diff against its base branch (`feat/contractor-hub`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: HSE and quality hub on the company page, set in Settings
- Base branch: `feat/contractor-hub`
- Size: 33 files changed, 1851 insertions(+), 154 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1045_contractor_hub.sql, 1046_hse_hub.sql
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
- chs.widgets_title
- chs.widgets_note
- chs.keys_title
- chs.keys_note
- tstd.settings_updated
- common.save
- common.cancel
- tstd.settings_read_only
- chs.title
- settings.audited
- hss.widgets_title
- hss.widgets_note
- hss.keys_title
- hss.keys_note
- hss.warn_title
- hss.warn_note
- hss.title

## Strings added (key names)
- en (283): zoom_in, zoom_out, show_outline, show_tiles, missing, cluster_tip, legend, title, note, enabled, tile_url, tile_url_note, tile_url_bad, min_zoom, max_zoom, default_zoom, zoom_bad, center_lat, center_lon, attribution, attribution_note, route_link, route_link_note, route_link_bad, coords_title
- ar (291): zoom_in, zoom_out, show_outline, show_tiles, missing, cluster_tip, legend, title, note, enabled, tile_url, tile_url_note, tile_url_bad, min_zoom, max_zoom, default_zoom, zoom_bad, center_lat, center_lon, attribution, attribution_note, route_link, route_link_note, route_link_bad, coords_title

## Tests added
- the contractor hub follows its settings (${c.locale}, ${c.w}px) (`apps/web/e2e/contractor-hub.spec.ts`)
- the HSE hub follows its settings (${c.locale}, ${c.w}px) (`apps/web/e2e/hse-hub.spec.ts`)
- Contractor hub (`apps/web/src/pages/contractorHub.test.tsx`)
- shows every card from the definition, with the counts of the keys set in Settings (`apps/web/src/pages/contractorHub.test.tsx`)
- Settings hides a card and changes the register keys of a count card, with a reason (`apps/web/src/pages/contractorHub.test.tsx`)
- HSE and quality hub (`apps/web/src/pages/hseHub.test.tsx`)
- shows every card from the definition, with the counts of the keys set in Settings (`apps/web/src/pages/hseHub.test.tsx`)
- Settings hides a card, changes the register keys and the warning level, with a reason (`apps/web/src/pages/hseHub.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1045_contractor_hub/migration.sql`
- `apps/api/prisma/migrations/1046_hse_hub/migration.sql`
- `apps/web/src/api/contractorHub.ts`
- `apps/web/src/api/hseHub.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/ContractorHub.tsx`
- `apps/web/src/components/HseHub.tsx`
- `apps/web/src/components/HubWidget.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/settings/ContractorHubSettings.tsx`
- `apps/web/src/pages/settings/HseHubSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1045_contractor_hub.sql`
- `db/sql/1046_hse_hub.sql`
Tests:
- `apps/api/test/ui-features.test.ts`
- `apps/web/e2e/contractor-hub.spec.ts`
- `apps/web/e2e/hse-hub.spec.ts`
- `apps/web/src/pages/contractorHub.test.tsx`
- `apps/web/src/pages/hseHub.test.tsx`
Docs:
- `docs/changelog-fragments/2026-11-29-contractor-hub.md`
- `docs/changelog-fragments/2026-11-29-hse-quality-hub.md`
- `docs/customer/README.md`
- `docs/customer/contractor-hub.md`
- `docs/customer/hse-quality-hub.md`
- `docs/reference/relations-map.md`
