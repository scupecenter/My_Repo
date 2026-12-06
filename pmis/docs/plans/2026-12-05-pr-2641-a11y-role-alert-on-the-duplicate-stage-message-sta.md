# Plan: a11y: role=alert on the duplicate-stage message (stacked on #1948)

Status: built and pushed as PR #2641; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `a11y/ae-dup-alert`; base: `feat/eng23-approval-engine`.

## Steps as built
1. e43fb8a266 a11y: role=alert on the duplicate-stage message (stacked on #1948)

## Scope
- API files: 0; web files: 1; database files: 0; test files: 0; docs files: 2.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/eng23-approval-engine`; this plan does not change it.
