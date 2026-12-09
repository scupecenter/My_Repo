# Plan: N-103: opt-in shared presence, visible to chosen roles (migration 0903)

Status: built and pushed as PR #2370; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `feat/presence-v3`; base: `main`.

## Steps as built
1. ea4cf77339 N-103 (0903): presence sharing: migration, settings and own opt-in API
2. c79403fd21 N-103 (0903): presence settings page, Profile opt-in and shared list, i18n, mocks, tests, spec, HANDOVER
3. ba61d260eb fix typecheck: narrow the presence query data before use
4. 05021b7617 fix test: where-used entry for security/presence (EN and AR)
5. 80c8b7a1d6 fix(N-103): register the presence controller and service in app.module (both lists, after NewDevice) - the original #840 never wired the routes
6. ca6b25ff82 chore(db): add the db/sql mirror of migration 0903_presence_sharing
7. 7afb4beb34 openapi: move schema properties back to their own schema (a union merge had interleaved them)
8. 3e023f51c3 docs: frag for PR #2370 (spec/plan/HANDOVER/fragment completeness)
9. a060f1e6af docs: hand-written Arabic changelog fragment for PR #2370
10. 9668f44001 fix typecheck: restore ViewLogSettings fields (updated_at, updated_by, version, can_edit) dropped by schema regen

## Scope
- API files: 4; web files: 11; database files: 2; test files: 1; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
