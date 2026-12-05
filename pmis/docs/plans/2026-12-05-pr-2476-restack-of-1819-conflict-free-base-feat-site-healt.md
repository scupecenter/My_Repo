# Plan: Restack of #1819: conflict-free (base feat/site-health-r merged in)

Status: built and pushed as PR #2476; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1819`; base: `feat/site-health-r`.

## Steps as built
1. 267dec86b7 feat(web): R2-15 site health score chip on the Site page
2. cb86882c2d Restore health chip default-off, dashboard region filter for the Site health card (DB-B2), tests, HANDOVER row, spec text
3. 81224dfb37 chore(db): add missing db/sql mirror(s): 0884_site_health_score

## Scope
- API files: 0; web files: 9; database files: 1; test files: 2; docs files: 4.
- Migration: yes, see the spec note. Contract: unchanged.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `feat/site-health-r`; this plan does not change it.
