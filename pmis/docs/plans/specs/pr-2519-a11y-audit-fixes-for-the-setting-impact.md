# A11y audit fixes for the setting impact preview boxes

Spec note for PR #2519, written in the verification pass from the diff against its base branch (feat/setting-impact-preview). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: A11y audit fixes for the setting impact preview boxes
- Base branch: `feat/setting-impact-preview`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/ImpactPreview.tsx`
- `apps/web/src/components/impactPreviewA11y.test.ts`
## Tests
- `apps/web/src/components/impactPreviewA11y.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-impact-boxes-a11y.md`
