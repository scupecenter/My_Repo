# AI field masking: prompts omit masked_fields_for(ai)

Spec note for PR #1807, extracted from the diff against its base branch (`feat/m208-field-masking`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI field masking: prompts omit masked_fields_for(ai)
- Base branch: `feat/m208-field-masking`
- Size: 76 files changed, 4850 insertions(+), 72 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 1661_ai_foundation.sql, 1662_ai_retention.sql, 1844_audit_log_retention.sql, 1845_audit_archive_export.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /ai/draft-text (`apps/api/src/ai/ai-features.controller.ts`)
- POST /ai/doc-reading (`apps/api/src/ai/ai-features.controller.ts`)
- POST /ai/data-quality (`apps/api/src/ai/ai-features.controller.ts`)
- POST /ai/search (`apps/api/src/ai/ai-features.controller.ts`)
- POST /ai/summarize (`apps/api/src/ai/ai-features.controller.ts`)
- GET /settings/ai (`apps/api/src/ai/ai.controller.ts`)
- PUT /settings/ai (`apps/api/src/ai/ai.controller.ts`)
- PUT /settings/ai/key (`apps/api/src/ai/ai.controller.ts`)
- GET /settings/ai/calls (`apps/api/src/ai/ai.controller.ts`)
- GET /archive (`apps/api/src/logs/logs.controller.ts`)
- POST /archive/exports (`apps/api/src/logs/logs.controller.ts`)
- GET /archive/exports/:id/download (`apps/api/src/logs/logs.controller.ts`)

## Contract paths added
- /audit-log/archive
- /audit-log/archive/exports
- /audit-log/archive/exports/{id}/download
- /settings/ai
- /settings/ai/key
- /settings/ai/calls
- /ai/draft-text
- /ai/summarize
- /ai/search
- /ai/data-quality
- /ai/doc-reading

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
- aiset.retention_tip
- aiset.retention
- and 20 more

## Strings added (key names)
- en (68): title, note, blocked, access, access_tip, access_off, access_read, access_read_write, kill, provider, prov_local, prov_external, endpoint, models, default_model, timeout, external_allowed, external_allowed_tip, fallback, fallback_tip, features, f_draft_text, f_draft_text_tip, f_summarize, f_summarize_tip
- ar (68): title, note, blocked, access, access_tip, access_off, access_read, access_read_write, kill, provider, prov_local, prov_external, endpoint, models, default_model, timeout, external_allowed, external_allowed_tip, fallback, fallback_tip, features, f_draft_text, f_draft_text_tip, f_summarize, f_summarize_tip

## Tests added
- the AI evaluation set (`apps/api/test/ai-eval.test.ts`)
- the fixture is well-formed: unique ids, a known feature, a prompt and at least one check per case (`apps/api/test/ai-eval.test.ts`)
- every shipped case passes through the streaming client against the fake model (`apps/api/test/ai-eval.test.ts`)
- the runner catches a failing answer and never aborts the set (`apps/api/test/ai-eval.test.ts`)
- POST /ai/draft-text (`apps/api/test/ai-features.test.ts`)
- answers through the model and cites the site it read (`apps/api/test/ai-features.test.ts`)
- a site the caller cannot see is a 404; a user without the ai right is refused; a switched-off feature is refused (`apps/api/test/ai-features.test.ts`)
- the body is validated (`apps/api/test/ai-features.test.ts`)
- POST /ai/summarize (`apps/api/test/ai-features.test.ts`)
- answers with the site and its tasks as sources (`apps/api/test/ai-features.test.ts`)
- POST /ai/search (`apps/api/test/ai-features.test.ts`)
- maps the question to the closed filter, counts and cites matches as the caller; a user without the ai right is refused (`apps/api/test/ai-features.test.ts`)
- POST /ai/data-quality (`apps/api/test/ai-features.test.ts`)
- answers with findings or a clean bill, cites only sites, refuses a user without the ai right (`apps/api/test/ai-features.test.ts`)
- POST /ai/doc-reading (`apps/api/test/ai-features.test.ts`)
- sends the image to the model as a data-URL part and cites the upload; the door and the validation hold (`apps/api/test/ai-features.test.ts`)
- field masking reaches summarize and data quality too (`apps/api/test/ai-features.test.ts`)
- a masked name never enters the summarize or data-quality prompt, while the sources still name the sites (`apps/api/test/ai-features.test.ts`)
- field masking on the AI side (privacy.masked_fields, migration 1843) (`apps/api/test/ai-features.test.ts`)
- a masked field never enters the prompt; unmasking restores it (`apps/api/test/ai-features.test.ts`)
- the endpoint rule and redaction (unit) (`apps/api/test/ai-foundation.test.ts`)
- external needs https and a public address; local needs a loopback or private address (`apps/api/test/ai-foundation.test.ts`)
- redactText replaces the listed substrings; providerModel picks the default, then the first (`apps/api/test/ai-foundation.test.ts`)
- GET and PUT /settings/ai (`apps/api/test/ai-foundation.test.ts`)
- a plain user reads the public part only; an admin reads the full state; edits need the step-up and If-Match (`apps/api/test/ai-foundation.test.ts`)
- saves and audits; the same values again are a 409; a key is write-only, per provider and stored as ciphertext (`apps/api/test/ai-foundation.test.ts`)
- the call doors (`apps/api/test/ai-foundation.test.ts`)
- a call needs the mode, the feature switch, the ai view right and the provider lock; the daily cap holds; text stays out while keep_text is off (`apps/api/test/ai-foundation.test.ts`)
- the retention sweep (1662) (`apps/api/test/ai-foundation.test.ts`)
- ai_retention_tick deletes only the audit rows older than retention_days (`apps/api/test/ai-foundation.test.ts`)
- the client against a fake model server (`apps/api/test/ai-foundation.test.ts`)
- streams one chat completion, accumulates the tokens and returns the text and byte counts (`apps/api/test/ai-foundation.test.ts`)
- a non-stream answer is a bad-stream error, not a hang (`apps/api/test/ai-foundation.test.ts`)
- migration 1844: audit_log retention (`apps/api/test/audit-log-retention.test.ts`)
- retention defaults to 365 days and set/get validates the floor (`apps/api/test/audit-log-retention.test.ts`)
- the purge archives the expired prefix, deletes it and the chain verifies past it; the reader doors the archive (`apps/api/test/audit-log-retention.test.ts`)
- exports the archived prefix as CSV; admin-only, requester-only download, audited (migration 1845) (`apps/api/test/audit-log-retention.test.ts`)
- AI screen (`apps/web/src/pages/ai/AiPage.test.tsx`)
- AI off: the page says so and runs nothing (`apps/web/src/pages/ai/AiPage.test.tsx`)
- the draft tab: pick a site, draft, and the answer cites the site (`apps/web/src/pages/ai/AiPage.test.tsx`)
- and 12 more

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/1661_ai_foundation/migration.sql`
- `apps/api/prisma/migrations/1662_ai_retention/migration.sql`
- `apps/api/prisma/migrations/1844_audit_log_retention/migration.sql`
- `apps/api/prisma/migrations/1845_audit_archive_export/migration.sql`
- `apps/api/src/ai/ai-eval.ts`
- `apps/api/src/ai/ai-features.controller.ts`
- `apps/api/src/ai/ai-features.service.ts`
- `apps/api/src/ai/ai.client.ts`
- `apps/api/src/ai/ai.controller.ts`
- `apps/api/src/ai/ai.service.ts`
- `apps/api/src/app.factory.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/documents/zip.service.ts`
- `apps/api/src/jobs/jobs.service.ts`
- `apps/api/src/logs/job-runs.service.ts`
- `apps/api/src/logs/logs.controller.ts`
- `apps/api/src/logs/logs.service.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/ai.ts`
- `apps/web/src/api/logs.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/types.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/lib/policy.ts`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.admin.ts`
- `apps/web/src/mocks/handlers.logs.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/mocks/settingsData.ts`
- `apps/web/src/pages/ai/AiPage.tsx`
- `apps/web/src/pages/logs/AuditLog.tsx`
- `apps/web/src/pages/settings/AiSettings.tsx`
- `apps/web/src/pages/settings/Retention.tsx`
- `apps/web/src/pages/settings/Settings.tsx`
- `apps/web/src/pages/settings/settingsWhereUsed.ts`
- `contracts/openapi.yaml`
- `db/sql/1661_ai_foundation.sql`
- `db/sql/1662_ai_retention.sql`
- `db/sql/1844_audit_log_retention.sql`
- `db/sql/1845_audit_archive_export.sql`
Tests:
- `apps/api/test/ai-eval.test.ts`
- `apps/api/test/ai-eval/cases.json`
- `apps/api/test/ai-features.test.ts`
- `apps/api/test/ai-foundation.test.ts`
- `apps/api/test/audit-log-retention.test.ts`
- `apps/web/src/pages/ai/AiPage.test.tsx`
- `apps/web/src/pages/logs/logs.test.tsx`
- `apps/web/src/pages/phase3b.test.tsx`
- `apps/web/src/pages/settings/AiSettings.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-citations-spec.md`
- `docs/changelog-fragments/2026-12-02-ai-data-quality.md`
- `docs/changelog-fragments/2026-12-02-ai-doc-reading.md`
- `docs/changelog-fragments/2026-12-02-ai-draft-text.md`
- `docs/changelog-fragments/2026-12-02-ai-eval-set.md`
- `docs/changelog-fragments/2026-12-02-ai-field-masking-spec.md`
- `docs/changelog-fragments/2026-12-02-ai-foundation.md`
- `docs/changelog-fragments/2026-12-02-ai-masking.md`
- `docs/changelog-fragments/2026-12-02-ai-nl-search.md`
- `docs/changelog-fragments/2026-12-02-ai-retention.md`
- `docs/changelog-fragments/2026-12-02-ai-streaming.md`
- `docs/changelog-fragments/2026-12-02-ai-summarize.md`
- `docs/changelog-fragments/2026-12-02-audit-archive-export.md`
- `docs/changelog-fragments/2026-12-02-audit-log-retention.md`
- `docs/ops/data-reset.md`
- `docs/reference/relations-map.md`
- `docs/spec/ai-answer-citations.md`
- `docs/spec/ai-evaluation.md`
- `docs/spec/ai-field-masking.md`
- `docs/spec/ai-foundation.md`
- `docs/spec/audit-log-retention.md`
- `docs/spec/field-masking.md`
