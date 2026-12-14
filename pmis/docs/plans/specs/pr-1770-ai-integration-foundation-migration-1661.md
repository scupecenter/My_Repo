# AI integration foundation (migration 1661): off by default, admin-only, audited

Spec note for PR #1770, extracted from the diff against its base branch (`main`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI integration foundation (migration 1661): off by default, admin-only, audited
- Base branch: `main`
- Size: 32 files changed, 2121 insertions(+), 6 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1661_ai_foundation.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /settings/ai (`apps/api/src/ai/ai.controller.ts`)
- PUT /settings/ai (`apps/api/src/ai/ai.controller.ts`)
- PUT /settings/ai/key (`apps/api/src/ai/ai.controller.ts`)
- GET /settings/ai/calls (`apps/api/src/ai/ai.controller.ts`)

## Contract paths added
- /settings/ai
- /settings/ai/key
- /settings/ai/calls

## Schema models added
- none

## Settings keys referenced
- aiset.blocked
- settings.audited
- aiset.endpoint
- aiset.models
- aiset.default_model
- aiset.timeout
- aiset.key_replace
- aiset.key_set
- aiset.key_saved
- ui.guard_settings
- aiset.title
- aiset.note
- aiset.access_tip
- aiset.access
- aiset.access_off
- aiset.access_read
- aiset.access_read_write
- aiset.provider
- aiset.prov_local
- aiset.prov_external
- aiset.kill
- aiset.external_allowed_tip
- aiset.external_allowed
- aiset.fallback_tip
- aiset.fallback
- aiset.features
- aiset.per_user_daily
- aiset.global_daily
- aiset.keep_text_tip
- aiset.keep_text
- and 15 more

## Strings added (key names)
- en (55): title, note, blocked, access, access_tip, access_off, access_read, access_read_write, kill, provider, prov_local, prov_external, endpoint, models, default_model, timeout, external_allowed, external_allowed_tip, fallback, fallback_tip, features, f_draft_text, f_draft_text_tip, f_summarize, f_summarize_tip
- ar (55): title, note, blocked, access, access_tip, access_off, access_read, access_read_write, kill, provider, prov_local, prov_external, endpoint, models, default_model, timeout, external_allowed, external_allowed_tip, fallback, fallback_tip, features, f_draft_text, f_draft_text_tip, f_summarize, f_summarize_tip

## Tests added
- the endpoint rule and redaction (unit) (`apps/api/test/ai-foundation.test.ts`)
- external needs https and a public address; local needs a loopback or private address (`apps/api/test/ai-foundation.test.ts`)
- redactText replaces the listed substrings; providerModel picks the default, then the first (`apps/api/test/ai-foundation.test.ts`)
- GET and PUT /settings/ai (`apps/api/test/ai-foundation.test.ts`)
- a plain user reads the public part only; an admin reads the full state; edits need the step-up and If-Match (`apps/api/test/ai-foundation.test.ts`)
- saves and audits; the same values again are a 409; a key is write-only, per provider and stored as ciphertext (`apps/api/test/ai-foundation.test.ts`)
- the call doors (`apps/api/test/ai-foundation.test.ts`)
- a call needs the mode, the feature switch, the ai view right and the provider lock; the daily cap holds; text stays out while keep_text is off (`apps/api/test/ai-foundation.test.ts`)
- the client against a fake model server (`apps/api/test/ai-foundation.test.ts`)
- posts one chat completion and returns the text and byte counts (`apps/api/test/ai-foundation.test.ts`)
- Settings > AI (`apps/web/src/pages/settings/AiSettings.test.tsx`)
- a plain user is blocked; an admin sees the page off by default (`apps/web/src/pages/settings/AiSettings.test.tsx`)
- the admin picks the mode, configures the local provider, sets its key and saves with a reason; the audit table renders (`apps/web/src/pages/settings/AiSettings.test.tsx`)
- the kill switch puts the mode back to off with a reason (`apps/web/src/pages/settings/AiSettings.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1661_ai_foundation/migration.sql`
- `apps/api/src/ai/ai.client.ts`
- `apps/api/src/ai/ai.controller.ts`
- `apps/api/src/ai/ai.service.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/api/ai.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/settings/AiSettings.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1661_ai_foundation.sql`
Tests:
- `apps/api/test/ai-foundation.test.ts`
- `apps/api/test/field-trips.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
- `apps/web/src/pages/settings/AiSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-foundation.md`
- `docs/customer/assistant.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/spec/ai-foundation.md`
