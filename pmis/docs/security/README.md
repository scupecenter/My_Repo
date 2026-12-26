# Security decisions

Authentication and authorization decisions live here:

- [ADR 0002: Authentication](0002-authentication.md)
- [ADR 0003: Authorization](0003-authorization.md)

## Disposition

- The authentication and authorization documents stay in the repository in
  general form. They were moved from the architecture-decision folder to this
  security section with their content unchanged, and the in-repository links
  to them were updated.
- The database-security tests stay in the repository at
  `pmis/tests/db-security/`, so they can run in continuous integration.
  Deleting them would remove security regression tests without removing
  anything from the repository history.
- No internal review material is present in the repository, so nothing is
  moved out of it. If such material ever appears and is not needed for
  operation or checking, it moves out only after a complete readable copy
  exists outside the repository and the move is proven zero-loss file by
  file. No file needed for operation or checking is moved or deleted before
  that proof.
