# feat(alerts): company document expiry kind (0771, 0.15.489)

Spec note for PR #648, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: feat(alerts): company document expiry kind (0771, 0.15.489)
- Base branch: `main`
- Migration: 6008_company_doc_expiry_kind 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/settings/alert-rules.service.ts`
Web:
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/alert-rules.test.ts`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-company-doc-expiry-alert.md`
- `docs/changelog-fragments/2026-12-04-f31-648-renumber-6008.md`
- `docs/ops/company-doc-expiry-alert.md`
- `docs/reference/relations-map.md`
