# Architecture item 23: one SSO stack on approved libraries, guarded

- `src/sso/` (#4058) is the sole Entra/OIDC + SAML + SCIM + LDAP stack, now
  on the libraries Ahmed approved: `openid-client` (certified, JWS
  signature validation explicitly enabled) + `jose` for OIDC,
  `@node-saml/node-saml` for SAML, `scimmy` for the SCIM filter grammar,
  `ldapts` for LDAP. The hand-rolled JWT/XML-canonicalization/BER code is
  deleted; OIDC transport stays pinned-HTTPS against DNS rebinding.
- `sso-single-stack.test.ts` fails if a competing implementation
  (auth/oidc, auth/saml, settings/sso) reappears, a door disappears, a
  provider loses settings/test coverage, or hand-rolled protocol code
  returns.
- Competing carriers (#853, #3093, #3190, #3681, #3539, #3600, #3895,
  #3906) are named in `docs/spec/sso-single-stack.md`; none is closed by
  this change — line-by-line duplication proof against the survivor does
  not exist yet for carriers with their own migrations/identity page.
