# Check new SQL mirrors match migration numbers

Spec note for PR #1975, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: Check new SQL mirrors match migration numbers
- Base branch: `main`
- Contract (`contracts/openapi.yaml`): not changed
- Strings: not changed

## Files
Other:
- `.github/workflows/ci.yml`
- `tools/install/check-mirror-names.sh`

## Tests
- `apps/api/test/field-trips.test.ts`

## Docs
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-02-mirror-name-check.md`

## Commits (without merges)
- docs: HANDOVER row and Arabic changelog fragment (#1975)
- check-mirror-names.sh: skip mirror files already on origin/main with the same content (stacked branches that merged main later showed them as added)
- Add CI check that new SQL mirrors match migration numbers; rename warranty mirror to 1137
