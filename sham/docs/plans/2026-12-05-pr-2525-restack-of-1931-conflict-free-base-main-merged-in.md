# Plan: Restack of #1931: conflict-free (base main merged in)

Status: built and pushed as PR #2525; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1931`; base: `main`.

## Steps as built
1. ba85fc5a1f N-136: list the weather paths in the hybrid-mode list test
2. 7854d9ef4b Fix red CI: drop unused _auth param (API lint), wire UnsavedGuard in WeatherSettings (Decision 11)

## Scope
- API files: 2; web files: 1; database files: 0; test files: 1; docs files: 0.
- Migration: none. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
