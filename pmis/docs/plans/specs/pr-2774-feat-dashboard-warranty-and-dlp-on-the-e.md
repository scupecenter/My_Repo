# feat(dashboard): warranty and DLP on the expiry radar and hub tiles (FINAL-D1 follow-up)

Spec note for PR #2774, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(dashboard): warranty and DLP on the expiry radar and hub tiles (FINAL-D1 follow-up)
- Base branch: `main`
- Migration: 4170_warranty_dlp_radar_seed 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/dashboardHubCards.test.tsx`
- `apps/web/src/pages/dashboardHubCards.tsx`
## Tests
- `apps/api/test/warranty-dlp-radar-seed.test.ts`
- `apps/web/src/pages/dashboardHubCards.test.tsx`
## Docs
- `docs/changelog-fragments/2026-11-30-warranty-dlp-radar.md`
