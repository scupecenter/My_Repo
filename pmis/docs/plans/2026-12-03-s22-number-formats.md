# Plan: S22, the organization number format (settings deep review item 22)

1. Migration `4732_display_numbers` + byte-identical mirror: `display_numbers_json()` (the setting with its defaults) and
   `admin_save_display_numbers(jsonb, text, int)` (admin check, reason, If-Match, validation, audit `display_numbers_update`),
   owned by `pmis_definer`, `EXECUTE` to `pmis_app` (the 2771 pattern).
2. API: `src/display-numbers/` (module, zod schema, service, controller): GET open to every signed-in user, PUT admin; registered
   in `app.module.ts`. Contract: `DisplayNumbersInput`/`DisplayNumbers`, paths `/settings/display-numbers`, history line 0.15.3914;
   `schema.d.ts` regenerated.
3. Web: `api/displayNumbers.ts` hooks; `lib/numberFormat.ts` (`setOrgFormat`, `fmtOrgNum`, `orgNa`) fed by a `Shell` effect; the
   card `NumberFormatSettings.tsx` (read-only without the edit right) under Settings > Screens > Number format; WHERE_USED entry.
4. Consumers: `ChartView`, `RegisterViews`, `SiteMasterGrid`, `SiteDispatch`, `Warehouse`, `WarehouseLogistics` rewire their plain
   figures; `Dashboard` falls back to the organization format when its own `dash_number_format` section is absent
   (`useDashNumberFormatSection`).
5. Mocks: in-memory setting with the same doors (guard on GET, admin on PUT, If-Match, validation, step-up); `realApi.ts` and the
   localSignIn expected list gain the two endpoints.
6. Tests: `lib/numberFormat.test.ts`, `pages/settings/numberFormatSettings.test.tsx`, API `test/display-numbers.test.ts`.
7. Docs: this plan, `docs/specs/s22-number-formats.md`, `docs/customer/number-formats.md`, the changelog fragment, the relations map.
