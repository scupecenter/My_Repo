# R3-40 FR-12 part: conditional formatting on Approvals, site snags and the task timeline

Spec note for PR #2357, written in the verification pass from the diff against its base branch (spec/ta8-settings-default). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: R3-40 FR-12 part: conditional formatting on Approvals, site snags and the task timeline
- Base branch: `spec/ta8-settings-default`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/components/SiteSnags.tsx`
- `apps/web/src/components/TaskRow.tsx`
- `apps/web/src/components/TaskRowFormat.test.tsx`
- `apps/web/src/pages/Approvals.tsx`
- `apps/web/src/pages/Site.tsx`
## Tests
- `apps/web/src/components/TaskRowFormat.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-cond-format-cards.md`
- `docs/ops/cond-format-all-tables.md`
