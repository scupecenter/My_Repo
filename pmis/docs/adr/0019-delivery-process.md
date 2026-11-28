# ADR 0019: Delivery process

- Status: Accepted, 2026-11-28 (owner decisions of 2026-11-26 to 2026-11-28, collected).
- Related: `CONTRIBUTING.md`, `SECURITY.md`, `pmis/infra/README.md`, `docs/ops/deploy-and-migrations.md`.

## Context
Many people and agents change the same repository, and the result is deployed on the owner's server. A bad merge or a wrong migration order can break that server.

## Decision
1. **Everything on branches.** Work goes on a branch and reaches `main` only through a pull request. One branch and one pull request per item.
2. **Merge at a full pass.** A pull request is merged only when all eight checks pass on its current head, it is mergeable, and `main` is not red.
3. **One at a time, first come first served.** In dependency order. Before each merge: migration numbers and contract labels are unique across `main` and every open pull request; after a merge the next pull request is rebased and re-checked.
4. **Squash merge, pinned.** By the API with the full head sha, an explicit title and message. The commit carries the repository owner's identity, no tool or assistant attribution, no co-author trailer.
5. **The merged branch is deleted**, so only `main` and branches with open pull requests exist. An unmerged branch is deleted only on the owner's word.
6. **Migrations** are additive, forward only, numbered in order, mirrored byte for byte in `db/sql`. A change to an accumulating SQL function patches its stored text in place and idempotently.
7. **Docs travel with the change.** No pull request is complete without its documentation (README feature list, handover, plan or spec, relations map, security note, in-app guide, contract). The CHANGELOG entry is written in the pull request body and collected into `CHANGELOG.md` in merge order by the maintainer.
8. **Secret scan.** The history scan covers every branch. A known false positive is ignored by its exact fingerprint, never by a path or a rule. A key-looking literal in a mock or test is replaced by an obvious placeholder before review.
9. **No deploy** without the owner's permission. Nothing is sent to production by a pull request.

## Consequences
- A red pull request is fixed in one batch push; a push only to retrigger CI is not allowed.
- The record of what was merged and when is the pull request list plus `CHANGELOG.md`.
