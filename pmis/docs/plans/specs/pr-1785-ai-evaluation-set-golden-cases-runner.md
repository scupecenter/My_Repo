# AI evaluation set: golden cases + runner

Spec note for PR #1785, extracted from the diff against its base branch (`spec/ai-streaming`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI evaluation set: golden cases + runner
- Base branch: `spec/ai-streaming`
- Size: 8 files changed, 177 insertions(+), 3 deletions(-)
- Class: Behavior-changing: touches apps/api
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: unchanged

## API routes added or changed
- none

## Contract paths added
- none

## Schema models added
- none

## Settings keys referenced
- none

## Strings added (key names)
- en (0): none
- ar (0): none

## Tests added
- the AI evaluation set (`apps/api/test/ai-eval.test.ts`)
- the fixture is well-formed: unique ids, a known feature, a prompt and at least one check per case (`apps/api/test/ai-eval.test.ts`)
- every shipped case passes through the streaming client against the fake model (`apps/api/test/ai-eval.test.ts`)
- the runner catches a failing answer and never aborts the set (`apps/api/test/ai-eval.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ai/ai-eval.ts`
- `apps/api/src/app.module.ts`
Tests:
- `apps/api/test/ai-eval.test.ts`
- `apps/api/test/ai-eval/cases.json`
- `apps/api/test/ai-foundation.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-eval-set.md`
- `docs/spec/ai-evaluation.md`
