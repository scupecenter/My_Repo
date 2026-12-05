# AI write side: proposals, approval, execution as the user (migration 2020)

Spec note for PR #1811, extracted from the diff against its base branch (`spec/ai-masking`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI write side: proposals, approval, execution as the user (migration 2020)
- Base branch: `spec/ai-masking`
- Size: 30 files changed, 2263 insertions(+), 14 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts, db
- Migration: 2020_ai_write.sql
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- GET /ai/write (`apps/api/src/ai/ai-write.controller.ts`)
- PUT /settings/ai/write (`apps/api/src/ai/ai-write.controller.ts`)
- PUT /settings/ai/write/key (`apps/api/src/ai/ai-write.controller.ts`)
- GET /ai/write/requests (`apps/api/src/ai/ai-write.controller.ts`)
- POST /ai/write/propose (`apps/api/src/ai/ai-write.controller.ts`)
- POST /ai/write/requests/:id/approve (`apps/api/src/ai/ai-write.controller.ts`)
- POST /ai/write/requests/:id/second (`apps/api/src/ai/ai-write.controller.ts`)
- POST /ai/write/requests/:id/reject (`apps/api/src/ai/ai-write.controller.ts`)

## Contract paths added
- /ai/write
- /settings/ai/write
- /settings/ai/write/key
- /ai/write/requests
- /ai/write/propose
- /ai/write/requests/{id}/approve
- /ai/write/requests/{id}/second
- /ai/write/requests/{id}/reject

## Schema models added
- none

## Settings keys referenced
- aiwrite.set_title
- aiwrite.set_note
- aiwrite.set_mode
- aiwrite.set_enabled
- aiwrite.set_on
- aiwrite.set_appr
- aiwrite.set_has_key
- aiwrite.set_no_key
- aiwrite.set_key
- aiwrite.set_second
- aiwrite.set_second_note
- aiwrite.set_user_cap
- aiwrite.set_global_cap
- aiwrite.set_save
- settings.audited
- aiwrite.set_key_note

## Strings added (key names)
- en (38): tab, note, off, instruction, propose, approve, reject, t_register_key, t_record_id, t_task_id, t_slot_id, scope_draft_records, scope_comments, scope_status_moves, scope_documents, status_proposed, status_running, status_applied, status_failed, status_rejected, set_title, set_note, set_mode, set_enabled, set_on
- ar (38): tab, note, off, instruction, propose, approve, reject, t_register_key, t_record_id, t_task_id, t_slot_id, scope_draft_records, scope_comments, scope_status_moves, scope_documents, status_proposed, status_running, status_applied, status_failed, status_rejected, set_title, set_note, set_mode, set_enabled, set_on

## Tests added
- AI write (`apps/api/test/ai-write.test.ts`)
- is off by default: no scope is usable and a proposal is refused before any model call (`apps/api/test/ai-write.test.ts`)
- the switches and the tokens are admin-only, need the step-up, and a token is write-only ciphertext (`apps/api/test/ai-write.test.ts`)
- needs the ai.write right: a reader is refused, the writer proposes, only the asker approves, a refused execution is recorded as failed (`apps/api/test/ai-write.test.ts`)
- a rejected proposal never runs; the daily write cap refuses more (`apps/api/test/ai-write.test.ts`)
- AI write second approver (optional, off by default) (`apps/api/test/ai-write.test.ts`)
- while on, the asker needs another holder of ai.write to confirm first; the asker never confirms their own; it still runs as the asker (`apps/api/test/ai-write.test.ts`)
- AI write (`apps/web/src/pages/ai/AiWrite.test.tsx`)
- off by default: the write tab says so and offers no proposal (`apps/web/src/pages/ai/AiWrite.test.tsx`)
- the admin switches a scope on with its token, then a proposal waits for approval and runs once approved (`apps/web/src/pages/ai/AiWrite.test.tsx`)
- a proposal shows what would change, then approve runs it; reject closes it (`apps/web/src/pages/ai/AiWrite.test.tsx`)
- AI write second approver (`apps/web/src/pages/ai/AiWrite.test.tsx`)
- while the switch is on, the asker cannot approve until another holder of ai.write confirms; another person proposal can be confirmed (`apps/web/src/pages/ai/AiWrite.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/prisma/migrations/2020_ai_write/migration.sql`
- `apps/api/prisma/migrations/4901_masked_fields/migration.sql`
- `apps/api/src/ai/ai-write.controller.ts`
- `apps/api/src/ai/ai-write.service.ts`
- `apps/api/src/ai/ai.service.ts`
- `apps/api/src/app.module.ts`
- `apps/api/src/permissions/catalogue.ts`
- `apps/web/src/api/ai.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/ai/AiPage.tsx`
- `apps/web/src/pages/ai/AiWriteTab.tsx`
- `apps/web/src/pages/settings/AiSettings.tsx`
- `apps/web/src/pages/settings/AiWriteSettings.tsx`
- `contracts/openapi.yaml`
- `db/sql/2020_ai_write.sql`
- `db/sql/4901_masked_fields.sql`
Tests:
- `apps/api/test/ai-features.test.ts`
- `apps/api/test/ai-foundation.test.ts`
- `apps/api/test/ai-write.test.ts`
- `apps/web/src/lib/lib.test.ts`
- `apps/web/src/pages/ai/AiWrite.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-write.md`
- `docs/ops/data-reset.md`
- `docs/spec/ai-foundation.md`
- `docs/spec/ai-write-link.md`
