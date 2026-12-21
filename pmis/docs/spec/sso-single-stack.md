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

## Approved libraries, no hand-rolled protocol code

Ahmed approved the single stack on certified/maintained libraries; the
narrow standard-library implementations that preceded them are deleted:

- OIDC: `openid-client` (OpenID Certified relying party) builds the
  authorization URL, redeems the code and validates the id_token, with
  JWS signature validation explicitly enabled
  (`enableNonRepudiationChecks` — the library otherwise trusts TLS to the
  token endpoint alone); `jose` verifies an id_token against a fetched
  key set. PKCE/state/nonce come from the library.
- SAML: `@node-saml/node-saml` builds Authn/Logout requests, generates SP
  metadata and validates Responses and LogoutRequests (XML parsing,
  Exclusive Canonicalization and RSA signature checks are the library's).
  A signature is always required: signed assertion by default, signed
  Response when that setting is off, unsigned refused in both modes.
  `@xmldom/xmldom` only reads admin-supplied IdP metadata and the Response
  envelope; trust values come from the library-verified assertion.
- SCIM: `scimmy` parses the RFC 7644 list-filter grammar; an unparseable
  or unsupported filter is refused 400, never widened to a full list.
  Resource doors stay the one ext-integrations `scim` kind on DB doors.
- LDAP: `ldapts` speaks BER/bind/search/StartTLS/LDAPS.

Transport stays product-owned on purpose: every outbound OIDC request
(discovery, JWKS, token exchange, secret probe) runs through the
pinned-HTTPS engine as the library's custom fetch — resolved once, public
addresses only, no redirect followed — so DNS rebinding cannot steer a
client secret or a key fetch to a private address. The discovery document
is fetched through that transport and checked here (Entra answers a domain
tenant with the GUID issuer); the validated metadata then configures the
library. XXE/DOCTYPE documents are refused before any SAML parser runs.

## Competing implementations

These must not merge beside this stack: #853 (OIDC), #3906
(OIDC/SAML/SCIM carriers, superseded by this restack), #3093/#3190/#3681
(SAML auth stack), #3600 (auth/oidc + auth/saml repair), #3539
(settings/sso door), #3895 (SCIM test/verify, absorbed into the SSO test
door). None is closed by this carrier: closure needs line-by-line
duplication proof against this survivor, and several carry content this
stack does not contain (their own migrations and, for #3539/#3600, the
broader identity page), so that proof does not exist yet.
`apps/api/test/sso-single-stack.test.ts` is the in-tree guard: it fails if
a second stack reappears, a door disappears, a provider loses its
settings/test door, or the replaced hand-rolled code creeps back. Door
tests: oidc-id-token, saml-sso, sso-settings, ldap-signin, scim-filter,
scim-patch.
