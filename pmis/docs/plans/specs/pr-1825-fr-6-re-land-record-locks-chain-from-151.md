# FR-6 re-land: record locks chain (from #1511)

Spec note for PR #1825, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: FR-6 re-land: record locks chain (from #1511)
- Base branch: `main`
- Size: 96 files changed, 7044 insertions(+), 17 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 0921_entity_kinds.sql, 0922_record_links.sql, 0923_file_sources.sql, 0924_entity_features.sql, 1116_record_locks.sql, 1117_record_column_locks.sql, 1980_label_kinds_from_catalogue.sql, 921_entity_kinds.sql, 922_record_links.sql, 923_file_sources.sql, 924_entity_features.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- PUT /entities/:kind/:id/follow (`apps/api/src/relations/entity-actions.controller.ts`)
- DELETE /entities/:kind/:id/follow (`apps/api/src/relations/entity-actions.controller.ts`)
- GET /entities/:kind/:id/labels (`apps/api/src/relations/entity-actions.controller.ts`)
- GET /entities/:kind/:id/activity (`apps/api/src/relations/entity-actions.controller.ts`)
- GET /entities/:kind/:id/comments (`apps/api/src/relations/entity-comments.controller.ts`)
- GET /entity-features (`apps/api/src/relations/entity-features.controller.ts`)
- PATCH /settings/entity-features/:code (`apps/api/src/relations/entity-features.controller.ts`)
- GET /entity-kinds (`apps/api/src/relations/entity-kinds.controller.ts`)
- PATCH /settings/entity-kinds/:kind (`apps/api/src/relations/entity-kinds.controller.ts`)
- GET /file-sources (`apps/api/src/relations/file-sources.controller.ts`)
- GET /files (`apps/api/src/relations/file-sources.controller.ts`)
- PATCH /settings/file-sources/:source (`apps/api/src/relations/file-sources.controller.ts`)
- GET /link-types (`apps/api/src/relations/link-types.controller.ts`)
- GET /record-links (`apps/api/src/relations/link-types.controller.ts`)
- PATCH /settings/link-types/:code (`apps/api/src/relations/link-types.controller.ts`)
- GET /settings/record-locks (`apps/api/src/relations/record-locks.controller.ts`)
- PUT /settings/record-locks (`apps/api/src/relations/record-locks.controller.ts`)
- GET /settings/record-locks/columns (`apps/api/src/relations/record-locks.controller.ts`)
- PUT /settings/record-locks/columns (`apps/api/src/relations/record-locks.controller.ts`)
- GET /entities/:kind/:id/lock (`apps/api/src/relations/record-locks.controller.ts`)
- PUT /entities/:kind/:id/lock (`apps/api/src/relations/record-locks.controller.ts`)

## Contract paths added
- /entity-kinds
- /settings/entity-kinds/{kind}
- /link-types
- /settings/link-types/{code}
- /record-links
- /file-sources
- /settings/file-sources/{source}
- /files
- /entity-features
- /settings/entity-features/{code}
- /entities/{kind}/{id}/comments
- /entities/{kind}/{id}/follow
- /entities/{kind}/{id}/labels
- /entities/{kind}/{id}/activity
- /settings/record-locks
- /settings/record-locks/columns
- /entities/{kind}/{id}/lock

## Schema models added
- none

## Settings keys referenced
- settings.ef_title
- settings.ef_note
- settings.ef_code
- settings.ef_name
- settings.ef_owner
- settings.ef_module
- settings.ef_state
- settings.ef_active
- settings.ef_hidden
- common.edit
- settings.ef_edit
- settings.ef_saved
- settings.ef_name_en
- settings.ef_name_ar
- settings.ef_order
- settings.ek_title
- settings.ek_note
- settings.ek_kind
- settings.ek_name
- settings.ek_module
- settings.ek_related
- settings.ek_state
- common.yes
- common.no
- settings.ek_active
- settings.ek_hidden
- settings.ek_edit
- settings.ek_saved
- settings.ek_name_en
- settings.ek_name_ar
- and 31 more

## Strings added (key names)
- en (89): section_registers_entity-kinds, ek_title, ek_note, ek_kind, ek_name, ek_module, ek_related, ek_state, ek_active, ek_hidden, ek_edit, ek_saved, ek_name_en, ek_name_ar, ek_order, section_registers_link-types, lt_title, lt_note, lt_code, lt_name, lt_from, lt_count, lt_state, lt_active, lt_hidden
- ar (89): section_registers_entity-kinds, ek_title, ek_note, ek_kind, ek_name, ek_module, ek_related, ek_state, ek_active, ek_hidden, ek_edit, ek_saved, ek_name_en, ek_name_ar, ek_order, section_registers_link-types, lt_title, lt_note, lt_code, lt_name, lt_from, lt_count, lt_state, lt_active, lt_hidden

## Tests added
- follow, labels and activity by kind (`apps/api/test/entity-actions.test.ts`)
- follows and stops following a site, and the switch in Settings hides the follow (`apps/api/test/entity-actions.test.ts`)
- reads labels of a record, refuses a kind without the feature and a bad id (`apps/api/test/entity-actions.test.ts`)
- gives the same activity as the task history, and a stranger gets 404 on both (`apps/api/test/entity-actions.test.ts`)
- merges history and comments into one feed with include=comments, oldest first, and pages it (`apps/api/test/entity-actions.test.ts`)
- record locks (FR-6 step 3, migration 1116) (`apps/api/test/entity-actions.test.ts`)
- is off by default, locks and unlocks with a reason, and lists the events in the feed (`apps/api/test/entity-actions.test.ts`)
- one comment reader (`apps/api/test/entity-comments.test.ts`)
- returns the same thread as the task reader, and a stranger gets 404 on both (`apps/api/test/entity-comments.test.ts`)
- refuses a bad kind or id, a kind without the feature, and follows the Settings switch (`apps/api/test/entity-comments.test.ts`)
- entity features (`apps/api/test/entity-features.test.ts`)
- lists the seeded rows and filters by kind (`apps/api/test/entity-features.test.ts`)
- every row points at an existing table and a known kind (`apps/api/test/entity-features.test.ts`)
- a rename needs a reason and If-Match, is audited, and an unknown field or code is refused (`apps/api/test/entity-features.test.ts`)
- a person without the admin right cannot edit (`apps/api/test/entity-features.test.ts`)
- entity kinds (`apps/api/test/entity-kinds.test.ts`)
- lists the seeded kinds, and every kind of the related panel is in the catalogue with has_related (`apps/api/test/entity-kinds.test.ts`)
- a rename needs a reason and If-Match, is audited, and an unknown field or kind is refused (`apps/api/test/entity-kinds.test.ts`)
- a person without the admin right cannot edit (`apps/api/test/entity-kinds.test.ts`)
- entity_ref resolves a site and a user, and nothing for an unknown or hidden kind (`apps/api/test/entity-kinds.test.ts`)
- watches and label links only accept a kind of the catalogue (`apps/api/test/entity-kinds.test.ts`)
- file sources (`apps/api/test/file-sources.test.ts`)
- lists the three seeded sources (`apps/api/test/file-sources.test.ts`)
- a rename needs a reason and If-Match, is audited, and an unknown field or source is refused (`apps/api/test/file-sources.test.ts`)
- a person without the admin right cannot edit (`apps/api/test/file-sources.test.ts`)
- reading the files of a record needs a known kind, a uuid and a record the caller can read (`apps/api/test/file-sources.test.ts`)
- files_of never returns a storage key (`apps/api/test/file-sources.test.ts`)
- labels follow the catalogue of kinds (migration 1980) (`apps/api/test/labels.test.ts`)
- a kind that gets a labels row in entity_features gets labels with no code change; hiding the row stops new labels but not reading (`apps/api/test/labels.test.ts`)
- record links (`apps/api/test/record-links.test.ts`)
- lists the seeded link type with its count (`apps/api/test/record-links.test.ts`)
- a rename needs a reason and If-Match, is audited, and an unknown field or type is refused (`apps/api/test/record-links.test.ts`)
- a person without the admin right cannot edit (`apps/api/test/record-links.test.ts`)
- the store holds exactly the declared link fields that carry a record id (no row missing, none extra) (`apps/api/test/record-links.test.ts`)
- the sync follows a change of the field and of the declaration (`apps/api/test/record-links.test.ts`)
- reading the links of a record needs a known kind, a uuid and a record the caller can read (`apps/api/test/record-links.test.ts`)
- record lock guard (`apps/api/test/record-lock-guard.test.ts`)
- refuses nothing while the switch is off, even for a locked record (`apps/api/test/record-lock-guard.test.ts`)
- refuses a non-admin writer of a locked record with register_locked while the switch is on, and nobody else (`apps/api/test/record-lock-guard.test.ts`)
- does not refuse a kind that is left out in Settings (`apps/api/test/record-lock-guard.test.ts`)
- and 22 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/0921_entity_kinds/migration.sql`
- `apps/api/prisma/migrations/0922_record_links/migration.sql`
- `apps/api/prisma/migrations/0923_file_sources/migration.sql`
- `apps/api/prisma/migrations/0924_entity_features/migration.sql`
- `apps/api/prisma/migrations/1116_record_locks/migration.sql`
- `apps/api/prisma/migrations/1117_record_column_locks/migration.sql`
- `apps/api/prisma/migrations/1980_label_kinds_from_catalogue/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/labels/labels.service.ts`
- `apps/api/src/relations/entity-actions.controller.ts`
- `apps/api/src/relations/entity-actions.service.ts`
- `apps/api/src/relations/entity-comments.controller.ts`
- `apps/api/src/relations/entity-comments.service.ts`
- `apps/api/src/relations/entity-features.controller.ts`
- `apps/api/src/relations/entity-features.service.ts`
- `apps/api/src/relations/entity-kinds.controller.ts`
- `apps/api/src/relations/entity-kinds.service.ts`
- `apps/api/src/relations/file-sources.controller.ts`
- `apps/api/src/relations/file-sources.service.ts`
- `apps/api/src/relations/link-types.controller.ts`
- `apps/api/src/relations/link-types.service.ts`
- `apps/api/src/relations/record-locks.controller.ts`
- `apps/api/src/relations/record-locks.service.ts`
- `apps/web/src/api/entityFeatures.ts`
- `apps/web/src/api/entityKinds.ts`
- `apps/web/src/api/fileSources.ts`
- `apps/web/src/api/linkTypes.ts`
- `apps/web/src/api/recordLocks.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/RecordLockButton.tsx`
- `apps/web/src/components/SiteDocuments.tsx`
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/CompanyRecords.tsx`
- `apps/web/src/pages/Site.tsx`
- `apps/web/src/pages/settings/EntityFeaturesSettings.tsx`
- `apps/web/src/pages/settings/EntityKindsSettings.tsx`
- `apps/web/src/pages/settings/FileSourcesSettings.tsx`
- `apps/web/src/pages/settings/LinkTypesSettings.tsx`
- `apps/web/src/pages/settings/RecordLocksSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/0921_entity_kinds.sql`
- `db/sql/0922_record_links.sql`
- `db/sql/0923_file_sources.sql`
- `db/sql/0924_entity_features.sql`
- `db/sql/1116_record_locks.sql`
- `db/sql/1117_record_column_locks.sql`
- `db/sql/1980_label_kinds_from_catalogue.sql`
- `db/sql/921_entity_kinds.sql`
- `db/sql/922_record_links.sql`
- `db/sql/923_file_sources.sql`
- `db/sql/924_entity_features.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/entity-actions.test.ts`
- `apps/api/test/entity-comments.test.ts`
- `apps/api/test/entity-features.test.ts`
- `apps/api/test/entity-kinds.test.ts`
- `apps/api/test/file-sources.test.ts`
- `apps/api/test/labels.test.ts`
- `apps/api/test/record-links.test.ts`
- `apps/api/test/record-lock-guard.test.ts`
- `apps/web/src/components/RecordLockButton.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/entityActions.test.tsx`
- `apps/web/src/pages/settings/entityComments.test.tsx`
- `apps/web/src/pages/settings/entityFeaturesSettings.test.tsx`
- `apps/web/src/pages/settings/entityKindsSettings.test.tsx`
- `apps/web/src/pages/settings/fileSourcesSettings.test.tsx`
- `apps/web/src/pages/settings/linkTypesSettings.test.tsx`
- `apps/web/src/pages/settingsScreens.test.tsx`
- `tests/db-security/cases/F5_grants_rls_inventory.sql`
Docs:
- `docs/changelog-fragments/2026-12-01-entity-activity-feed.md`
- `docs/changelog-fragments/2026-12-01-labels-catalogue.md`
- `docs/changelog-fragments/2026-12-01-record-column-locks.md`
- `docs/changelog-fragments/2026-12-01-record-lock-buttons.md`
- `docs/changelog-fragments/2026-12-01-record-lock-guard-test.md`
- `docs/changelog-fragments/2026-12-01-record-locks.md`
- `docs/ops/entity-activity-feed.md`
- `docs/ops/entity-labels-catalogue.md`
- `docs/ops/record-locks.md`
- `docs/reference/relations-map.md`
