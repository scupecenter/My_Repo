# feat(sites): real Dismantle sub-section, CW/TE badge and RFD document type (Q41)

Spec note for PR #2757, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(sites): real Dismantle sub-section, CW/TE badge and RFD document type (Q41)
- Base branch: `main`
- Migration: 4877_dismantle_rfd_document 
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/api/types.ts`
- `apps/web/src/lib/sitePhases.ts`
- `apps/web/src/lib/streams.ts`
- `apps/web/src/pages/Sites.tsx`
- `apps/web/src/pages/sitePhases.test.tsx`
- `apps/web/src/pages/sitesDismantle.test.tsx`
## Tests
- `apps/web/src/pages/sitePhases.test.tsx`
- `apps/web/src/pages/sitesDismantle.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-dismantle-stream-web.md`
