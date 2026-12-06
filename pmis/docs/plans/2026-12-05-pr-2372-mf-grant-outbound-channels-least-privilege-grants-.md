# Plan: MF-GRANT-OUTBOUND-CHANNELS: least-privilege grants for outbound_channels (guarded, draft)

Status: built and pushed as PR #2372; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `mf-grant-outbound-channels`; base: `main`.

## Steps as built
1. 7e767bb8ce MF-GRANT-OUTBOUND-CHANNELS: least-privilege app_grants block for outbound_channels (no-op until the table exists)
2. 5b8fc2b83a docs: spec note for #2372, from the PR's own code and commits (additive)

## Scope
- API files: 0; web files: 0; database files: 1; test files: 0; docs files: 3.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
