# N-135 Knowledge Base / SOP wiki (migrations 2730-2732)

Spec note for PR #1937, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-135 Knowledge Base / SOP wiki (migrations 2730-2732)
- Base branch: `main`
- Size: 44 files changed, 3024 insertions(+), 21 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2730_kb_core.sql, 2731_kb_setting.sql, 2732_kb_nav_search.sql, app_grants.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /articles (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- POST /articles (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- GET /articles/:id (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- PUT /articles/:id (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- POST /articles/:id/status (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- GET /articles/:id/revisions (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- POST /articles/:id/files (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- DELETE /articles/:id/files/:fileId (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- GET /knowledge-base (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)
- PUT /knowledge-base (`apps/api/src/knowledge-base/knowledge-base.controller.ts`)

## Contract paths added
- /knowledge-base/articles
- /knowledge-base/articles/{id}
- /knowledge-base/articles/{id}/status
- /knowledge-base/articles/{id}/revisions
- /knowledge-base/articles/{id}/files
- /knowledge-base/articles/{id}/files/{file_id}
- /settings/knowledge-base

## Schema models added
- none

## Settings keys referenced
- knowledge_base.settings
- common.loading
- common.save
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (69): knowledge_base, linked, knowledge, section_screens_knowledge-base, title, subtitle, search, category, all_categories, status, all_statuses, status_draft, status_published, status_archived, to_draft, to_published, to_archived, new_page, edit_page, edit, preview, back, open_screen, history, updated
- ar (69): knowledge_base, linked, knowledge, section_screens_knowledge-base, title, subtitle, search, category, all_categories, status, all_statuses, status_draft, status_published, status_archived, to_draft, to_published, to_archived, new_page, edit_page, edit, preview, back, open_screen, history, updated

## Tests added
- Knowledge Base (N-135) (`apps/api/test/knowledge-base.test.ts`)
- is off by default and a plain user cannot change the setting (`apps/api/test/knowledge-base.test.ts`)
- an editor writes a draft with a reason; a plain user cannot write (`apps/api/test/knowledge-base.test.ts`)
- a draft is hidden from readers; a published page is hidden while the module is off (`apps/api/test/knowledge-base.test.ts`)
- with the module on, a reader sees the page, filters by route, and the search group finds it (`apps/api/test/knowledge-base.test.ts`)
- a role audience limits who reads the page (`apps/api/test/knowledge-base.test.ts`)
- attaches and removes a Document Library file; revisions and audit rows are kept (`apps/api/test/knowledge-base.test.ts`)
- the data reset keeps the three tables (`apps/api/test/knowledge-base.test.ts`)
- switches the module off again (`apps/api/test/knowledge-base.test.ts`)
- Knowledge Base markdown (N-135) (`apps/web/src/lib/markdown.test.tsx`)
- parses headings, paragraphs and lists (`apps/web/src/lib/markdown.test.tsx`)
- allows only app paths and https links (`apps/web/src/lib/markdown.test.tsx`)
- never inserts raw HTML and drops an unsafe link target (`apps/web/src/lib/markdown.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2730_kb_core/migration.sql`
- `apps/api/prisma/migrations/2731_kb_setting/migration.sql`
- `apps/api/prisma/migrations/2732_kb_nav_search/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/knowledge-base/knowledge-base.controller.ts`
- `apps/api/src/knowledge-base/knowledge-base.service.ts`
- `apps/api/src/search/search.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/knowledgeBase.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/search.ts`
- `apps/web/src/components/ScreenHelp.tsx`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/icons.ts`
- `apps/web/src/lib/markdown.tsx`
- `apps/web/src/mocks/browser.ts`
- `apps/web/src/mocks/handlers.knowledgeBase.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/server.ts`
- `apps/web/src/pages/KnowledgeBase.tsx`
- `apps/web/src/pages/settings/KnowledgeBaseSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/2730_kb_core.sql`
- `db/sql/2731_kb_setting.sql`
- `db/sql/2732_kb_nav_search.sql`
- `db/sql/app_grants.sql`
Tests:
- `apps/api/test/field-trips.test.ts`
- `apps/api/test/global-setup.ts`
- `apps/api/test/knowledge-base.test.ts`
- `apps/api/test/nav-layout.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/lib/markdown.test.tsx`
- `apps/web/src/lib/unsavedGuardCoverage.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-knowledge-base.md`
- `docs/reference/relations-map.md`
- `docs/spec/knowledge-base.md`
