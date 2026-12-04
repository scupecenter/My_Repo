# feat(unify): U-21 parties picker, step 1 (draft)

Spec note for PR #2050, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(unify): U-21 parties picker, step 1 (draft)
- Base branch: `main`
- Contract (`contracts/openapi.yaml`): changed
- Strings: not changed

## Files
API:
- `apps/api/src/app.module.ts`
- `apps/api/src/parties/parties.controller.ts`
- `apps/api/src/parties/parties.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/mocks/realApi.ts`

## Tests
- `apps/api/test/parties-picker.test.ts`

## Docs
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-u21-parties-picker.md`

## Commits (without merges)
- fix(mocks): pass GET /parties/picker through to the real server
- feat(unify): U-21 parties picker, step 1
