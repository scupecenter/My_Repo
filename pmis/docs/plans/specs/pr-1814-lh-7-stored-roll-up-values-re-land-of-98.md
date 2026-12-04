# LH-7 stored roll-up values (re-land of #983, migration 1675)

Spec note for PR #1814, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: LH-7 stored roll-up values (re-land of #983, migration 1675)
- Base branch: `feat/fr2-record-links-v2`
- Size: 25 files changed, 1427 insertions(+), 109 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1675_stored_rollups.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/rollups (`apps/api/src/relations/rollups.controller.ts`)
- PUT /settings/rollups/:code (`apps/api/src/relations/rollups.controller.ts`)

## Contract paths added
- /settings/rollups
- /settings/rollups/{code}

## Schema models added
- none

## Settings keys referenced
- settings.ru_title
- settings.ru_note
- settings.ru_new
- settings.ru_name
- settings.ru_host
- settings.ru_from
- settings.ru_agg
- settings.ru_values
- settings.lt_state
- settings.lt_active
- settings.lt_hidden
- common.edit
- settings.ru_edit
- settings.ru_saved
- settings.ru_code
- settings.lt_name_en
- settings.lt_name_ar
- settings.ru_link
- registers.choose
- settings.ru_field
- settings.ru_states
- settings.lt_order

## Strings added (key names)
- en (28): section_registers_rollups, ru_title, ru_note, ru_new, ru_edit, ru_saved, ru_code, ru_name, ru_host, ru_from, ru_agg, ru_values, ru_link, ru_field, ru_states, ru_agg_count, ru_agg_sum, ru_agg_min, ru_agg_max, ru_agg_latest, ru_agg_percent_done, ru_state_entry, ru_state_in_review, ru_state_in_approval, ru_state_approved
- ar (28): section_registers_rollups, ru_title, ru_note, ru_new, ru_edit, ru_saved, ru_code, ru_name, ru_host, ru_from, ru_agg, ru_values, ru_link, ru_field, ru_states, ru_agg_count, ru_agg_sum, ru_agg_min, ru_agg_max, ru_agg_latest, ru_agg_percent_done, ru_state_entry, ru_state_in_review, ru_state_in_approval, ru_state_approved

## Tests added
- stored roll-ups (`apps/api/test/rollups.test.ts`)
- a person without the admin right cannot read or save (`apps/api/test/rollups.test.ts`)
- refuses a link that is not declared and unknown fields, and a function that needs a field (`apps/api/test/rollups.test.ts`)
- stores the count of linked records, queues a change and refreshes it, and audits the save (`apps/api/test/rollups.test.ts`)
- keeps the stored tables out of reach of the app role (`apps/api/test/rollups.test.ts`)
- RollupValues (`apps/web/src/components/RollupValues.test.tsx`)
- shows a value with its time, marks a withheld one and ignores derived values that are not roll-ups (`apps/web/src/components/RollupValues.test.tsx`)
- renders nothing without roll-ups (`apps/web/src/components/RollupValues.test.tsx`)
- Settings, roll-ups (`apps/web/src/pages/settings/rollupsSettings.test.tsx`)
- lists the roll-ups and renames one with a reason (`apps/web/src/pages/settings/rollupsSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1675_stored_rollups/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/registers/registers.service.ts`
- `apps/api/src/relations/rollups.controller.ts`
- `apps/api/src/relations/rollups.service.ts`
- `apps/web/src/api/rollups.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/RollupValues.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/settings/RollupsSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1675_stored_rollups.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/rollups.test.ts`
- `apps/web/src/components/RollupValues.test.tsx`
- `apps/web/src/pages/settings/rollupsSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-stored-rollups.md`
- `docs/customer/record-links.md`
