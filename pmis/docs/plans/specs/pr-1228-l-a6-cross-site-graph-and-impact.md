# L-A6: cross-site graph and impact

Spec note for PR #1228, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: L-A6: cross-site graph and impact
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
- `apps/api/src/registers/link-impact.ts`
- `apps/api/src/registers/p4c.controller.ts`
- `apps/api/src/registers/p4c.service.ts`
Web:
- `apps/web/src/api/p4c.ts`
- `apps/web/src/components/LinkImpact.test.tsx`
- `apps/web/src/components/LinkImpact.tsx`
- `apps/web/src/components/RegisterDrawer.tsx`
- `apps/web/src/components/SiteGraph.tsx`
- `apps/web/src/components/SiteGraphDelay.test.tsx`
- `apps/web/src/components/TaskDelay.tsx`
- `apps/web/src/components/TaskDrawer.tsx`
- `apps/web/src/pages/Site.tsx`
## Tests
- `apps/api/test/link-impact.test.ts`
- `apps/web/src/components/LinkImpact.test.tsx`
- `apps/web/src/components/SiteGraphDelay.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-link-impact.md`
- `docs/ops/link-impact.md`
