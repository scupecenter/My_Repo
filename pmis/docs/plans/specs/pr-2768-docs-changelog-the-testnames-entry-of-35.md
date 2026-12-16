# docs(changelog): the TestNames entry of #353 as a fragment (restore #353)

Spec note for PR #2768, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: docs(changelog): the TestNames entry of #353 as a fragment (restore #353)
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
## Tests
## Docs
- this spec note only

## Wave-5 audit note (2026-12-16)
The TestNames changelog entry is already on main as `docs/changelog-fragments/2026-11-27-testnames.md` (same text, including the owner-approval clause), and its HANDOVER row is already on main too (the #2717 row). The fragment this carrier originally added (`2026-11-27-test-names.md`) is therefore NOT re-added: landing it would duplicate the changelog entry. The same entry is also carried by open #3234 (both of its files are already identical on main) and open #2124 (same `test-names.md` path); neither is closed here — duplication proof is reported for Ahmed's decision.
