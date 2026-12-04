# MO-6: motion levels, speed and depth (migration 0990)

Spec note for PR #946, written in the verification pass from the diff against its base branch (feat/motion-panels). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: MO-6: motion levels, speed and depth (migration 0990)
- Base branch: `feat/motion-panels`
- Migration: 0990_motion_levels 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/ui-prefs.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/lib/appearance.test.ts`
- `apps/web/src/lib/appearance.ts`
- `apps/web/src/pages/Profile.tsx`
## Tests
- `apps/api/test/ui-identity.test.ts`
- `apps/web/src/lib/appearance.test.ts`
## Docs
- `docs/changelog-fragments/2026-12-03-motion-levels.md`
