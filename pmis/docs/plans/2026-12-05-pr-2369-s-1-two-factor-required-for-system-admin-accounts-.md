# Plan: S-1: two-factor required for System Admin accounts (rebuild of #854, migration 3011)

Status: built and pushed as PR #2369; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `rebuild/mfa-admins-v3`; base: `main`.

## Steps as built
1. 4099b7043a S-1: two-factor required for System Admin accounts (rebuild of #854, migration 3011)
2. 264707eb99 feat(web): Settings link to two-factor self-enrolment (decZ88 piece of S-1)
3. d4f2b6e06e fix(install): fresh and unattended installs never turn on admin MFA (decZ88)
4. b3cd1c6272 Fix duplicate imports and duplicate mfa route (union-merge artifact)
5. f7a277644a fix(settings): restore security tab sections lost in a union merge (pages, tokens, explain, review, viewlog)
6. 26cdacb20c localSignIn list: mfa-admins routes in the order of realApi

## Scope
- API files: 4; web files: 11; database files: 1; test files: 2; docs files: 5.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
