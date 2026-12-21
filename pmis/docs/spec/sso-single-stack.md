# Single SSO stack (architecture item 23)

One implementation only: `apps/api/src/sso/` on carrier #4058 — Entra ID and
generic OIDC (discovery, PKCE, RS256 id_token, group sync/mapping, single
logout), SAML 2.0 (metadata import, signed assertions, attribute/group
mapping, SLO), SCIM (the one ext-integrations `scim` kind; its test/verify
runs inside the SSO test door), and LDAP bind. Settings live in
Settings > Security > SSO, all off by default; an admin enters tenant/client/
secret or SAML metadata and enables — activation only, no code afterwards.
Secrets are encrypted, write-only, never returned or logged; incomplete
activation is refused naming the missing field.

Competing implementations that must not merge beside it: #853 (OIDC),
#3906 (OIDC/SAML/SCIM carriers, superseded by this restack), #3600
(auth/oidc + auth/saml repair), #3539 (settings/sso door). They are not
closed here: closure needs Ahmed's approval after line-by-line duplication
proof. `apps/api/test/sso-single-stack.test.ts` is the in-tree guard: it
fails if a second stack reappears, a door disappears, or a provider loses
its settings/test door. Door tests: oidc-id-token, saml-sso, sso-settings,
ldap-signin, scim-patch.

Library note: OIDC/SAML verification is currently narrow standard-library
code (no OIDC/SAML library in the API dependencies), pinned-host HTTPS,
XXE refused, signature always required. Replacing it with an approved
library is a dependency decision for Ahmed; the guard above keeps it one
stack either way.
