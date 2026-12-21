# N-140 Ask stage A: the deterministic assistant behind ask.features (3210)

Spec note for PR #1949, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: N-140 Ask stage A: the deterministic assistant behind ask.features (3210)
- Base branch: `main`
- Size: 32 files changed, 1915 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 3210_ask.sql, 3220_ask_stage_b.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /ask/features (`apps/api/src/ask/ask.controller.ts`)
- POST /ask (`apps/api/src/ask/ask.controller.ts`)
- GET /settings/ask-features (`apps/api/src/ask/ask.controller.ts`)
- PUT /settings/ask-features (`apps/api/src/ask/ask.controller.ts`)

## Contract paths added
- /ask
- /ask/features
- /settings/ask-features

## Schema models added
- none

## Settings keys referenced
- ask.title
- ask.settings_note
- ask.enabled
- ask.tier
- ask.audit_all
- ask.confirm_query
- ask.model_endpoint
- tstd.settings_read_only
- ui.guard_settings
- settings.audited

## Strings added (key names)
- en (9): zoom_in, zoom_out, show_outline, show_tiles, missing, cluster_tip, legend, ask, section_screens_ask
- ar (9): zoom_in, zoom_out, show_outline, show_tiles, missing, cluster_tip, legend, ask, section_screens_ask

## Tests added
- Ask (N-140 stage A) (`apps/api/test/ask.test.ts`)
- is off by default: asking is refused with 403, the features read shows enabled false (`apps/api/test/ask.test.ts`)
- the settings door needs an admin, a reason and If-Match, and audits the change (`apps/api/test/ask.test.ts`)
- answers a KPI question from the catalogue as the caller, and writes the system-log audit line (`apps/api/test/ask.test.ts`)
- an unknown question answers none with hints, never a made-up answer (`apps/api/test/ask.test.ts`)
- validates the question (422) and keeps search terms on the search engine (`apps/api/test/ask.test.ts`)
- counts sites through the filter catalogue, as the caller (plan item 1) (`apps/api/test/ask.test.ts`)
- runs the on-demand checks of the alerts strip (plan item 4), never a made-up list (`apps/api/test/ask.test.ts`)
- Ask page (`apps/web/src/pages/askPage.test.tsx`)
- is off by default and says so (`apps/web/src/pages/askPage.test.tsx`)
- answers a question with links once the feature is on (`apps/web/src/pages/askPage.test.tsx`)
- Ask settings (`apps/web/src/pages/settings/askSettings.test.tsx`)
- is off by default, saves with a reason and moves the version (`apps/web/src/pages/settings/askSettings.test.tsx`)
- the server refuses a bad tier, a plain-http endpoint, a missing reason and a stale version (`apps/web/src/pages/settings/askSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/3210_ask/migration.sql`
- `apps/api/prisma/migrations/3220_ask_stage_b/migration.sql`
- `apps/api/src/app.module.ts`
- `apps/api/src/ask/ask-intents.ts`
- `apps/api/src/ask/ask.controller.ts`
- `apps/api/src/ask/ask.service.ts`
- `apps/api/src/me/me.service.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/ask.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/Shell.tsx`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/icons.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/pages/Ask.tsx`
- `apps/web/src/pages/settings/AskSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `contracts/openapi.yaml`
- `db/sql/3210_ask.sql`
- `db/sql/3220_ask_stage_b.sql`
Tests:
- `apps/api/test/ask.test.ts`
- `apps/api/test/misc.test.ts`
- `apps/web/src/components/navLayout.test.tsx`
- `apps/web/src/pages/askPage.test.tsx`
- `apps/web/src/pages/settings/askSettings.test.tsx`
- `tests/db-security/cases/100_ask_door.sql`
Docs:
- `docs/changelog-fragments/2026-12-02-n140-ask-stage-a.md`
