# Architecture item 23: one SSO stack, guarded

- `src/sso/` (#4058) is declared the sole Entra/OIDC + SAML + SCIM + LDAP
  stack; `sso-single-stack.test.ts` fails if a competing implementation
  (auth/oidc, auth/saml, settings/sso) reappears, a door disappears, or a
  provider loses settings/test coverage.
- Competing carriers (#853, #3906, #3600, #3539) are named in
  `docs/spec/sso-single-stack.md` for closure with Ahmed's approval and
  duplication proof; none is closed by this change.
