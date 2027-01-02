# AI screen: draft-text feature with citations

Spec note for PR #1795, extracted from the diff against its base branch (`spec/ai-field-masking-spec`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI screen: draft-text feature with citations
- Base branch: `spec/ai-field-masking-spec`
- Size: 19 files changed, 460 insertions(+), 25 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## API routes added or changed
- POST /ai/draft-text (`apps/api/src/ai/ai-features.controller.ts`)

## Contract paths added
- /ai/draft-text

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (7): title, off, empty_sites, sources, search, instruction, run
- ar (7): title, off, empty_sites, sources, search, instruction, run

## Tests added
- POST /ai/draft-text (`apps/api/test/ai-features.test.ts`)
- answers through the model and cites the site it read (`apps/api/test/ai-features.test.ts`)
- a site the caller cannot see is a 404; a user without the ai right is refused; a switched-off feature is refused (`apps/api/test/ai-features.test.ts`)
- the body is validated (`apps/api/test/ai-features.test.ts`)
- AI screen (`apps/web/src/pages/ai/AiPage.test.tsx`)
- AI off: the page says so and runs nothing (`apps/web/src/pages/ai/AiPage.test.tsx`)
- the draft tab: pick a site, draft, and the answer cites the site (`apps/web/src/pages/ai/AiPage.test.tsx`)
- feature switch off: the door refuses (`apps/web/src/pages/ai/AiPage.test.tsx`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ai/ai-features.controller.ts`
- `apps/api/src/ai/ai-features.service.ts`
- `apps/api/src/app.module.ts`
- `apps/web/src/App.tsx`
- `apps/web/src/api/ai.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/components/navItems.ts`
- `apps/web/src/i18n/ar.json`
- `apps/web/src/i18n/en.json`
- `apps/web/src/mocks/db.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `apps/web/src/mocks/realApi.ts`
- `apps/web/src/pages/ai/AiPage.tsx`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ai-features.test.ts`
- `apps/api/test/ai-foundation.test.ts`
- `apps/web/src/pages/ai/AiPage.test.tsx`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-draft-text.md`
