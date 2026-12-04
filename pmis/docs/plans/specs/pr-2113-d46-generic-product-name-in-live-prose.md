# D46: generic product name in live prose

Spec note for PR #2113, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: D46: generic product name in live prose
- Base branch: `main`
- Contract (`contracts/openapi.yaml`): changed
- Strings: not changed

## Files
API:
- `apps/api/package.json`
- `apps/api/src/main.ts`
Other:
- `.github/workflows/ci.yml`
- `tools/install/install-ubuntu.sh`

## Tests
- `apps/api/test/field-trips.test.ts`

## Docs
- `HANDOVER.md`
- `docs/changelog-fragments/2026-12-03-generic-product-name.md`
- `infra/RUNBOOK.md`

## Commits (without merges)
- docs: HANDOVER row (PR #2113)
- docs: generic product name in the openapi title and mobile scope text
- D46: generic name in the startup log line and the systemd Description
- D46: generic product name in prose (ci.yml comment, api package description, RUNBOOK sentence)
