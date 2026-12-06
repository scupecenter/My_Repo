# PR 2092: S-5, pin the last three tag-pinned actions in ci.yml by commit

Status: superseded on current main. Main now pins every action in `ci.yml` by commit (newer releases), so after the main merge this PR no longer changes `ci.yml`; it keeps only its notes. CI configuration only. No product code, no migration, no contract change.

## Problem
Most actions in `ci.yml` are pinned to a full commit hash. Three were still pinned to the moving tag `v4`: `actions/cache`, `actions/checkout` and `actions/setup-node`, in the Playwright and RLS-check jobs. A moved or re-tagged release would run in CI with no review.

## Change
Each of the three is pinned to the commit hash of its `v4` release, with a comment `# v4, pinned by commit (S-5)` so a later bump knows the version. No other line of `ci.yml` changes. An Arabic changelog fragment records the change under "security".

## Decisions
- Same style as the earlier pins: hash first, version in the comment.
- Each hash is the commit of the `v4` release of that action, so the PR changes how the action is pinned, not the major version that runs.

## Not done
- No move to a newer major version of any action.
- No automated pin bot (a separate decision).

## Tests
CI itself: the jobs that use the three actions must still start and pass.
