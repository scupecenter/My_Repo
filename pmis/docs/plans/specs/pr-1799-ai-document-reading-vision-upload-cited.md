# AI document reading (vision, upload cited)

Spec note for PR #1799, extracted from the diff against its base branch (`spec/ai-data-quality`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI document reading (vision, upload cited)
- Base branch: `spec/ai-data-quality`
- Size: 18 files changed, 232 insertions(+), 24 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /ai/doc-reading (`apps/api/src/ai/ai-features.controller.ts`)

## Contract paths added
- /ai/doc-reading

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- POST /ai/doc-reading (`apps/api/test/ai-features.test.ts`)
- sends the image to the model as a data-URL part and cites the upload; the door and the validation hold (`apps/api/test/ai-features.test.ts`)
- the doc tab reads one image and cites the upload (`apps/web/src/pages/ai/AiPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ai/ai-features.controller.ts`
- `apps/api/src/ai/ai-features.service.ts`
- `apps/api/src/ai/ai.client.ts`
- `apps/api/src/ai/ai.service.ts`
- `apps/api/src/app.factory.ts`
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
- `docs/changelog-fragments/2026-12-02-ai-doc-reading.md`
