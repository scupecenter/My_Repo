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

## Identity completion (migration 9633)

The seven unique items of the competing carriers #853 and #3600 live here
now, on the same approved libraries and complete settings: multiple SAML
IdPs (`saml_idps`, per-IdP label/entity/SSO/SLO/certificate/NameID/
attribute and group mapping/JIT/enforce/domains/button texts, providers
list and per-IdP login, ACS picks the IdP by issuer), Enforce SSO (global
and per-IdP; local password sign-in answers the same 401, System Admins
never blocked), admin-consent identity linking (an existing account links
by verified email only after a System Admin's one-time allowance, audited;
soft-deleted accounts never link), the Identity page (Settings > Security
> SSO identity panels: Microsoft 365 preset, OIDC, SAML SP + IdPs, SCIM
status with its secret edited in External Integrations), the Microsoft 365
preset door (`GET`/`PUT /settings/m365-sso`, merged into the SSO settings
behind the guarded key), the integration doors gate (esign/sync) and the
email_in_drafts RLS policy. See `identity-page.md`.

## Competing implementations

These must not merge beside this stack: #3906 (OIDC/SAML/SCIM carriers,
superseded by this restack), #3093/#3190/#3681 (SAML auth stack), #3539
(settings/sso door), #3895 (SCIM test/verify, absorbed into the SSO test
door). #853 and #3600 close as fully contained after the 9633 transfer:
their protocol, settings and UI content is superseded above and their
seven unique items are transferred; the hand-rolled OIDC/SAML-XML crypto,
the env-only allowed-domains switch and the old contract routes are
contrary to the approved-library activation-only stack and are not carried.
`apps/api/test/sso-single-stack.test.ts` is the in-tree guard: it fails if
a second stack reappears, a door disappears, a provider loses its
settings/test door, or the replaced hand-rolled code creeps back. Door
tests: oidc-id-token, saml-sso, sso-settings, sso-identity-completion,
ldap-signin, scim-complete, scim-patch.
