# Plan: perf(dashboard): delay card looks its periods up once per call (rebuild of #1404, migration 3010)

Status: built and pushed as PR #2300; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `rebuild/dash-delay-perf`; base: `main`.

## Steps as built
1. 0e11fe6833 perf(dashboard): the delay card looks its periods up once per call (migration 1365)
2. 49886ae5ba Add the dedicated delay-card test block (3010), ported from #1404

## Scope
- API files: 1; web files: 0; database files: 1; test files: 1; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
