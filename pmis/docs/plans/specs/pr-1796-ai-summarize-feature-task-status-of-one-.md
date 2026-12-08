# AI summarize feature (task status of one site)

Spec note for PR #1796, extracted from the diff against its base branch (`spec/ai-draft-text`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI summarize feature (task status of one site)
- Base branch: `spec/ai-draft-text`
- Size: 16 files changed, 292 insertions(+), 58 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /ai/summarize (`apps/api/src/ai/ai-features.controller.ts`)

## Contract paths added
- /ai/summarize

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): search
- ar (1): search

## Tests added
- POST /ai/summarize (`apps/api/test/ai-features.test.ts`)
- answers with the site and its tasks as sources (`apps/api/test/ai-features.test.ts`)
- the summarize tab answers with its sources (`apps/web/src/pages/ai/AiPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ai/ai-features.controller.ts`
- `apps/api/src/ai/ai-features.service.ts`
- `apps/api/src/app.module.ts`
- `apps/web/src/api/ai.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/ai/AiPage.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ai-features.test.ts`
- `apps/api/test/ai-foundation.test.ts`
- `apps/web/src/pages/ai/AiPage.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-summarize.md`
