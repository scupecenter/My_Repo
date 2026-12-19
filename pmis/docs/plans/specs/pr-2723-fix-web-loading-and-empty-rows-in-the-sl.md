# fix(web): loading and empty rows in the SLA rules table

Spec note for PR #2723, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(web): loading and empty rows in the SLA rules table
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: en and ar changed

## Files
API:
Web:
- `apps/web/src/pages/readStatesSla.test.tsx`
- `apps/web/src/pages/settings/SlaRuleAdmin.tsx`
## Tests
- `apps/web/src/pages/readStatesSla.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-04-sla-admin-states.md`
