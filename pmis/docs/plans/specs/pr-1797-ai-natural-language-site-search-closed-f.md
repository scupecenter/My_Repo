# AI natural-language site search (closed filter, cited sample)

Spec note for PR #1797, extracted from the diff against its base branch (`spec/ai-summarize`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI natural-language site search (closed filter, cited sample)
- Base branch: `spec/ai-summarize`
- Size: 15 files changed, 246 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /ai/search (`apps/api/src/ai/ai-features.controller.ts`)

## Contract paths added
- /ai/search

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (1): site_search
- ar (1): site_search

## Tests added
- POST /ai/search (`apps/api/test/ai-features.test.ts`)
- maps the question to the closed filter, counts and cites matches as the caller; a user without the ai right is refused (`apps/api/test/ai-features.test.ts`)
- the search tab answers with the filter and a cited sample (`apps/web/src/pages/ai/AiPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ai/ai-features.controller.ts`
- `apps/api/src/ai/ai-features.service.ts`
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
- `docs/changelog-fragments/2026-12-02-ai-nl-search.md`
