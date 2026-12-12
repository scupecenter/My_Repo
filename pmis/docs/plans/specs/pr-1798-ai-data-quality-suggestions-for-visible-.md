# AI data-quality suggestions for visible sites

Spec note for PR #1798, extracted from the diff against its base branch (`spec/ai-nl-search`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI data-quality suggestions for visible sites
- Base branch: `spec/ai-nl-search`
- Size: 15 files changed, 195 insertions(+), 18 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /ai/data-quality (`apps/api/src/ai/ai-features.controller.ts`)

## Contract paths added
- /ai/data-quality

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- POST /ai/data-quality (`apps/api/test/ai-features.test.ts`)
- answers with findings or a clean bill, cites only sites, refuses a user without the ai right (`apps/api/test/ai-features.test.ts`)
- the quality tab answers with the flagged sites (`apps/web/src/pages/ai/AiPage.test.tsx`)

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
- `docs/changelog-fragments/2026-12-02-ai-data-quality.md`
