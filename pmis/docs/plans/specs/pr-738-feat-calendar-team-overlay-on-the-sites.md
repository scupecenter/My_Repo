# feat(calendar): team overlay on the Sites calendar (N-087)

Status (checked against main 2026-12-09): 18 of 18 points executed, 0 open.

## Done (verified 2026-12-09)

Spec note for PR #738, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(calendar): team overlay on the Sites calendar (N-087)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/insights/insights.controller.ts`
- `apps/api/src/insights/insights.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/x.ts`
- `apps/web/src/components/CalendarGrid.tsx`
- `apps/web/src/components/SitesCalendar.tsx`
- `apps/web/src/components/teamOverlay.test.tsx`
- `apps/web/src/lib/monthGrid.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/web/src/components/teamOverlay.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr738-feat-calendar-team-overlay-on-the-sites.md`
- `docs/reference/relations-map.md`
