# Security decisions

Authentication and authorization decisions live here:

- [ADR 0002: Authentication](0002-authentication.md)
- [ADR 0003: Authorization](0003-authorization.md)

## Auth-docs / LICENSE move disposition (HOLD-AUTH-DOCS-LICENSE-MOVE)

- The authentication and authorization ADRs were moved from `pmis/docs/adr/` to this
  security section, with every in-repository link updated. Their content is unchanged.
  They stay public in the repository (item 41 / m109: auth docs are public).
- `.claude/` is not present in the repository.
- `.review/` is not present on `main` either (verified 2026-12-26 against main
  `561d9ab78274`: 0 paths under `.review/` in the 9,636-file tree, and code search for
  `.review/` returns 0). There is therefore nothing internal to move out of the
  repository for m109; if a `.review/` tree ever appears on a carrier, it moves out
  only after a complete readable copy exists outside the repository and the move is
  proven zero-loss file by file.
- The database-security suite stays in `pmis/tests/db-security/` (item 41 / m109:
  db-security tests stay, in CI). Deleting it would remove the security regression
  tests without removing anything from Git history. A move out of the repository is
  only effective together with making the repository private and rewriting history,
  which is a separate, destructive operation and is not done here.
  CI state, verified 2026-12-26: on `main` the suite itself is not yet wired into a
  workflow (only the grants checks run, in the RLS coverage job and merge gates).
  The wiring lives in carrier #3451 (`build/p-24-db-security-ci`), whose `ci.yml`
  adds the `db-security` job as blocking (ARCH46-28, with migration 999931 closing (renumbered from 99993 on union with main, where 99993 is committee_policy_links_guard)
  the definer-door debt); that carrier is the one that must land for this item, and
  the earlier report-only carrier #2940 was closed 2026-12-26 with a zero-file diff
  against main, so nothing was lost by closing it.
- `LICENSE` stays at the repository root, where GitHub and licence scanners detect it.
  Its wording is carried by the existing open licence PRs; it is not duplicated here.
