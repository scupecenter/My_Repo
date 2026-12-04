# UX-6 checklist sub-items from record links (re-land of #1118, migration 1678)

Spec note for PR #1824, extracted from the diff against its base branch (`feat/fr2-record-links-v2`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: UX-6 checklist sub-items from record links (re-land of #1118, migration 1678)
- Base branch: `feat/fr2-record-links-v2`
- Size: 59 files changed, 3377 insertions(+), 19 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1678_record_checklists.sql, 1679_checklist_sub_items.sql, 1680_file_sources.sql, 2771_file_limits.sql, 2772_job_hours.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- PUT /settings/file-limits (`apps/api/src/file-limits/file-limits.controller.ts`)
- GET /file-sources (`apps/api/src/relations/file-sources.controller.ts`)
- GET /files (`apps/api/src/relations/file-sources.controller.ts`)
- PATCH /settings/file-sources/:source (`apps/api/src/relations/file-sources.controller.ts`)
- GET /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- PUT /settings/schedules (`apps/api/src/schedules/schedules.controller.ts`)
- POST /settings/schedules/run-now (`apps/api/src/schedules/schedules.controller.ts`)
- GET / (`apps/api/src/workflow/record-checklist.controller.ts`)
- POST / (`apps/api/src/workflow/record-checklist.controller.ts`)
- PATCH /:item_id (`apps/api/src/workflow/record-checklist.controller.ts`)
- DELETE /:item_id (`apps/api/src/workflow/record-checklist.controller.ts`)

## Contract paths added
- /file-sources
- /settings/file-sources/{source}
- /files
- /checklists/{kind}/{entity_id}
- /checklists/{kind}/{entity_id}/{item_id}

## Schema models added
- none

## Settings keys referenced
- settings.fs_title
- settings.fs_note
- settings.fs_source
- settings.fs_name
- settings.fs_owner
- settings.fs_module
- settings.fs_state
- settings.fs_active
- settings.fs_hidden
- common.edit
- settings.fs_edit
- settings.fs_saved
- settings.fs_name_en
- settings.fs_name_ar
- settings.fs_order
- ui.checklists_title
- ui.checklists_note
- ui.checklists_sub_title
- ui.checklists_sub_note
- ui.checklists_done_states

## Strings added (key names)
- en (41): section_registers_file-sources, fs_title, fs_note, fs_source, fs_name, fs_owner, fs_module, fs_state, fs_active, fs_hidden, fs_edit, fs_saved, fs_name_en, fs_name_ar, fs_order, rollup, count, weight, weight_label, sub_title, sub_done, checklists_title, checklists_note, checklists_kind_task, checklists_kind_snag
- ar (41): section_registers_file-sources, fs_title, fs_note, fs_source, fs_name, fs_owner, fs_module, fs_state, fs_active, fs_hidden, fs_edit, fs_saved, fs_name_en, fs_name_ar, fs_order, rollup, count, weight, weight_label, sub_title, sub_done, checklists_title, checklists_note, checklists_kind_task, checklists_kind_snag

## Tests added
- file sources (`apps/api/test/file-sources.test.ts`)
- lists the three seeded sources (`apps/api/test/file-sources.test.ts`)
- a rename needs a reason and If-Match, is audited, and an unknown field or source is refused (`apps/api/test/file-sources.test.ts`)
- a person without the admin right cannot edit (`apps/api/test/file-sources.test.ts`)
- reading the files of a record needs a known kind, a uuid and a record the caller can read (`apps/api/test/file-sources.test.ts`)
- files_of never returns a storage key (`apps/api/test/file-sources.test.ts`)
- UX-6 record checklist (`apps/api/test/record-checklist.test.ts`)
- the generic door and the task door see the same items; the roll-up is derived (`apps/api/test/record-checklist.test.ts`)
- a reader cannot write (403), a stranger gets 404, an unknown kind is 404 and a bad item is 422 (`apps/api/test/record-checklist.test.ts`)
- UX-6 step 2: linked records of the listed link types count as sub-items, done by their state; Settings validates the keys (`apps/api/test/record-checklist.test.ts`)
- RecordChecklistPanel (`apps/web/src/components/RecordChecklist.test.tsx`)
- adds two items, ticks one and shows the derived percent (`apps/web/src/components/RecordChecklist.test.tsx`)
- a reader without the edit right sees the list but no add form (`apps/web/src/components/RecordChecklist.test.tsx`)
- Checklist sub-items from record links (`apps/web/src/components/RecordChecklistSub.test.tsx`)
- shows nothing until Settings lists a link type, then counts the linked records (`apps/web/src/components/RecordChecklistSub.test.tsx`)
- RecordFiles (`apps/web/src/components/RecordFiles.test.tsx`)
- shows nothing when the record owns no files and none are hidden, or the call failed (`apps/web/src/components/RecordFiles.test.tsx`)
- lists each file with source, size and scan state, and counts hidden ones without describing them (`apps/web/src/components/RecordFiles.test.tsx`)
- a row button reads nothing until it is opened, then says nothing is stored when empty (`apps/web/src/components/RecordFiles.test.tsx`)
- Settings, file sources (`apps/web/src/pages/settings/fileSourcesSettings.test.tsx`)
- lists the file sources and renames one with a reason (`apps/web/src/pages/settings/fileSourcesSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1678_record_checklists/migration.sql`
- `apps/api/prisma/migrations/1679_checklist_sub_items/migration.sql`
- `apps/api/prisma/migrations/1680_file_sources/migration.sql`
- `apps/api/prisma/migrations/2771_file_limits/migration.sql`
- `apps/api/prisma/migrations/2772_job_hours/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/file-limits/file-limits.controller.ts`
- `apps/api/src/file-limits/file-limits.schema.ts`
- `apps/api/src/file-limits/file-limits.service.ts`
- `apps/api/src/file-limits/file-limits.ts`
- `apps/api/src/relations/file-sources.controller.ts`
- `apps/api/src/relations/file-sources.service.ts`
- `apps/api/src/schedules/job-hours.ts`
- `apps/api/src/schedules/schedules.controller.ts`
- `apps/api/src/schedules/schedules.schema.ts`
- `apps/api/src/schedules/schedules.service.ts`
- `apps/api/src/workflow/record-checklist.controller.ts`
- `apps/api/src/workflow/record-checklist.service.ts`
- `apps/web/src/api/fileSources.ts`
- `apps/web/src/api/recordChecklist.ts`
- `apps/web/src/api/recordFiles.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/uiFeatures.ts`
- `apps/web/src/components/RecordChecklist.tsx`
- `apps/web/src/components/RecordFiles.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.dashboard.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/settings/FileSourcesSettings.tsx`
- `apps/web/src/pages/settings/InterfaceSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/1678_record_checklists.sql`
- `db/sql/1679_checklist_sub_items.sql`
- `db/sql/1680_file_sources.sql`
- `db/sql/2771_file_limits.sql`
- `db/sql/2772_job_hours.sql`
Tests:
- `apps/api/test/file-sources.test.ts`
- `apps/api/test/record-checklist.test.ts`
- `apps/api/test/ui-features.test.ts`
- `apps/web/src/components/RecordChecklist.test.tsx`
- `apps/web/src/components/RecordChecklistSub.test.tsx`
- `apps/web/src/components/RecordFiles.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/fileSourcesSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-record-files-panel.md`
- `docs/changelog-fragments/2026-12-02-ux6-record-checklists.md`
- `docs/changelog-fragments/2026-12-02-ux6-sub-items.md`
- `docs/customer/files-panel.md`
- `docs/reference/relations-map.md`
