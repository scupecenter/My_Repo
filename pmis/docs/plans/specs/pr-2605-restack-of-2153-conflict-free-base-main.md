# Restack of #2153: conflict-free (base main merged in)

Spec note for PR #2605, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Restack of #2153: conflict-free (base main merged in)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
## Tests
## Docs
- `docs/customer/README.md` (the two missing index rows: `outbound-chat.md`, `weather-overlay.md`; both documents are on main, the rows were not)

## Wave-5 audit note (2026-12-16)
The changelog fragment `docs/changelog-fragments/2026-12-03-customer-readme-rows.md` and this carrier's HANDOVER line are already on main, so they are not re-added. The original #2153 is still open and also carries a stale `apps/web/src/api/schema.d.ts` change (that path is no longer on main) plus its plan/spec notes; this restack lands only the README rows that were still missing.
