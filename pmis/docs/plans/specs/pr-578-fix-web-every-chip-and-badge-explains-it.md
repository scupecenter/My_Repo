# fix(web): every chip and badge explains itself on hover; Protected chips always have a reason [draft]

Spec note for PR #578, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): every chip and badge explains itself on hover; Protected chips always have a reason [draft]
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
- `apps/web/src/components/AutoHints.test.tsx`
- `apps/web/src/components/AutoHints.tsx`
- `apps/web/src/pages/settings/StreamColumns.tsx`
- `apps/web/src/pages/settings/studio/StudioColumns.tsx`
- `apps/web/src/pages/studioColumns.test.tsx`
## Tests
- `apps/web/src/components/AutoHints.test.tsx`
- `apps/web/src/pages/studioColumns.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-chip-hover-hints.md`
