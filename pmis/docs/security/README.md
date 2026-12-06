# Security decisions

Authentication and authorization decisions live here:

- [ADR 0002: Authentication](0002-authentication.md)
- [ADR 0003: Authorization](0003-authorization.md)

## Auth-docs / LICENSE move disposition (HOLD-AUTH-DOCS-LICENSE-MOVE)

- The authentication and authorization ADRs were moved from `pmis/docs/adr/` to this
  security section, with every in-repository link updated. Their content is unchanged.
- `.claude/` is not present in the repository.
- The database-security suite stays in `pmis/tests/db-security/`: deleting it would
  remove the security regression tests (and break their CI wiring) without removing
  anything from Git history. A move out of the repository is only effective together
  with making the repository private and rewriting history, which is a separate,
  destructive operation and is not done here.
- `LICENSE` stays at the repository root, where GitHub and licence scanners detect it.
  Its wording is carried by the existing open licence PRs; it is not duplicated here.
