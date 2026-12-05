# Plan: Restack of #1957: conflict-free (base main merged in)

Status: built and pushed as PR #2541; plan written from the diff after the fact, so it records what was done and adds no scope.
Head: `restack/1957`; base: `main`.

## Steps as built
1. 7e09ca0096 feat(N-128): asset QR labels and scan-to-count (module off by default, migration 2450)
2. ec2a88f3bc test: add the new routes to the hybrid-mode list in localSignIn
3. 0324fb47fe fix(N-128): ScanButton stayOpen prop, count tab type, exportName, optional item_code
4. 1002016915 Rename asset QR labels mirror and spec to 2451 (matches prisma migration 2451)
5. 8214444d4d fix(n128): align migration references to 2451 (folder, mirror, spec, comments)

## Scope
- API files: 6; web files: 19; database files: 2; test files: 4; docs files: 4.
- Migration: yes, see the spec note. Contract: changed.

## Verification
- CI on the PR head is the check. Tests added or changed by this PR are listed in the spec note.

## Not done
- Work outside the files above.
- Merge order for stacked PRs is set by the base branch `main`; this plan does not change it.
