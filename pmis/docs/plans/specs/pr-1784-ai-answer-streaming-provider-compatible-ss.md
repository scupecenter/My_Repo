# AI answer streaming (provider-compatible SSE)

Spec note for PR #1784, extracted from the diff against its base branch (`spec/ai-foundation`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: AI answer streaming (provider-compatible SSE)
- Base branch: `spec/ai-foundation`
- Size: 6 files changed, 72 insertions(+), 11 deletions(-)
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
- streams one chat completion, accumulates the tokens and returns the text and byte counts (`apps/api/test/ai-foundation.test.ts`)
- a non-stream answer is a bad-stream error, not a hang (`apps/api/test/ai-foundation.test.ts`)

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/ai/ai.client.ts`
- `apps/api/src/app.module.ts`
Tests:
- `apps/api/test/ai-foundation.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-streaming.md`
- `docs/spec/ai-foundation.md`
