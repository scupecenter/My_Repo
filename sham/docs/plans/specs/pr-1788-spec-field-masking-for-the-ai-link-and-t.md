# Spec: field masking for the AI link and the BI feed

Spec note for PR #1788, extracted from the diff against its base branch (`spec/ai-citations-spec`). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## Summary
- Title: Spec: field masking for the AI link and the BI feed
- Base branch: `spec/ai-citations-spec`
- Size: 7 files changed, 53 insertions(+), 20 deletions(-)
- Class: Behavior-changing: touches apps/api, apps/web, contracts
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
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
- none

## Files
Code:
- `HANDOVER.md`
- `apps/api/src/app.module.ts`
- `apps/web/src/mocks/handlers.settings.ts`
- `contracts/openapi.yaml`
Tests:
- `apps/api/test/ai-foundation.test.ts`
Docs:
- `docs/changelog-fragments/2026-12-02-ai-field-masking-spec.md`
- `docs/spec/ai-field-masking.md`
