# fix(db): resync 10 drifted db/sql mirrors to their migrations, add the missing 0422 mirror

Status (checked against main 2026-12-09): 1 of 1 points executed, 0 open.

Spec note for PR #2740, written in the verification pass from the diff against its base branch (main). It states what the PR contains and adds no scope.

## Covering spec
No separate spec document covers this slice; this note is its spec.

## What the PR changes
- Title: fix(db): resync 10 drifted db/sql mirrors to their migrations, add the missing 0422 mirror
- Base branch: `main`
- Migration: none
- Contract (`contracts/openapi.yaml`): unchanged
- Strings: no change

## Files
API:
Web:
## Tests
## Docs
- `docs/changelog-fragments/2026-12-04-mirror-sync.md`

## Done (verified 2026-12-09)

Content landed on main as commit 3151fdad5fa ("resync 10 drifted db/sql mirrors ... add the missing 0422 mirror (rebuilt on current main; replaces #2740)"); the missing mirror db/sql/421_section_ar.sql now exists; fragment 2026-12-04-mirror-sync.md on main
