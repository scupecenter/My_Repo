# Plan: Restack of #1803: conflict-free (base feat/m208-bi-tombstones merged in)

Status: built and pushed as PR #2475; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1803`; base: `feat/m208-bi-tombstones`.

## Steps as built
1. 54a2796ff4 feat(bi): one masking list for the AI context and the BI feed, sensitive fields seeded masked (m208)
2. 1dfb1b6fa5 contract: fix dangling refs in the masked-fields contract; regenerate schema.d.ts
3. bd4d44d735 m208: refuse duplicate (field, scope) pairs in the masking list; test dictionary and OData masking
4. 46003a9ec0 m208: SQL-level tests for the masking list (seed, scopes, admin door, audit)
5. ebe2bdb39e openapi: remove duplicate mapping keys left by the merge (lists unioned), regenerate schema
6. 00af9bc5bb HANDOVER row for #2475
7. 61b02b6ede app.module: split the comment that swallowed entries; drop duplicate entries

## Scope
- API files: 6; web files: 7; database files: 1; test files: 7; docs files: 3.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/m208-bi-tombstones`; this plan does not change it.
