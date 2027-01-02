# Gantt: propose a new milestone date through Change Control

Spec note for PR #760, written in the verification pass from the diff against its base branch (gantt/feat/zoom-export). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Gantt: propose a new milestone date through Change Control
- Base branch: `gantt/feat/zoom-export`
- Migration: 202701021624_gantt_date_proposal 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/sites/sites.controller.ts`
- `apps/api/src/sites/sites.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/api/sites.ts`
- `apps/web/src/components/SiteGantt.test.tsx`
- `apps/web/src/components/SiteGantt.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/web/src/components/SiteGantt.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-pr760-gantt-propose-a-new-milestone-date-throu.md`
- `docs/customer/README.md`
- `docs/customer/gantt-move-milestone.md`
