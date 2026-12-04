# FR-14: signature capture on a generated document

Spec note for PR #1238, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: FR-14: signature capture on a generated document
- Base branch: `main`
- Migration: 1168_form_signatures 
- Contract (`contracts/openapi.yaml`): changed
- Strings: en and ar changed

## Files
API:
- `apps/api/src/library/library.controller.ts`
- `apps/api/src/library/library.service.ts`
- `apps/api/src/library/render.ts`
Web:
- `apps/web/src/api/library.ts`
- `apps/web/src/api/schema.d.ts`
- `apps/web/src/pages/library/Forms.tsx`
- `apps/web/src/pages/library/SignaturePanel.test.tsx`
- `apps/web/src/pages/library/SignaturePanel.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Tests
- `apps/api/test/library-signature-block.test.ts`
- `apps/web/src/pages/library/SignaturePanel.test.tsx`
- `apps/web/src/pages/localSignIn.test.tsx`
## Docs
- `docs/changelog-fragments/2026-12-03-fr14-signatures.md`
- `docs/ops/data-reset.md`
