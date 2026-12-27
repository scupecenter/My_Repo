# Microsoft 365 / Entra ID SSO and SCIM

Status: OIDC sign-in and SCIM provisioning are implemented (migration
9632) and **off by default**; activation is on hold until the Entra
app-registration data (tenant id, client id, client secret, SCIM secret
token) is provided and an admin turns it on. Local sign-in stays the
fallback. SAML 2.0 sign-in is implemented in the same carrier and also
off by default.

## Carriers (no duplicates)

- OIDC sign-in (Entra is a tenant-specific OIDC issuer): the SSO carrier
  with PKCE, verified-email and allowed-domain rules, Settings > Security
  > SSO, off by default.
- SAML 2.0 sign-in (any IdP): SP-initiated HTTP-Redirect AuthnRequest
  (`GET /auth/sso/saml/sign-in`), SP metadata (`GET /auth/sso/saml/metadata`)
  and the HTTP-POST ACS (`POST /auth/sso/saml/acs`). Full bilingual
  settings, off by default: SP entity id, ACS URL override, IdP metadata
  URL/XML import (entity id, SSO URL and signing certificate are filled
  from the metadata), IdP SSO URL, IdP entity id, write-only IdP
  certificate, NameID format, signed-assertion requirement (on by
  default; an unsigned answer is always refused), clock skew,
  email/display-name/groups attribute names, group mapping rows, SAML JIT
  provisioning with its allowed-domain rule, and the sign-in button texts
  (English/Arabic). The ACS validates the signature (exclusive
  canonicalization, RSA-SHA256 against the configured certificate),
  issuer, audience, destination/recipient, the conditions window, the
  single-use AuthnRequest state bound to the browser cookie and assertion
  replay; then the shared identity link / JIT provisioning, group mapping
  (`sso_saml_groups_sync`) and proof-checked session. Every attempt is
  audited (`sso_signin_success` / `sso_signin_failure`); a settings change
  also notifies the System Admins through the central notifications
  (`notify_admins`) and needs a reason, step-up and If-Match. Test
  connection checks completeness, certificate validity and, when a
  metadata URL is set, that it answers and still matches (https only,
  public addresses only, no redirects).
- SCIM 2.0 provisioning/deprovisioning: the external-integrations carrier
  (`/scim/v2/Users`, `/scim/v2/Groups`), off by default, bearer secret
  stored encrypted and never returned. Provisioned accounts land as
  `pending_assignment`; SCIM never grants access by itself.

## Migration 9632

- Tables `sso_identities`, `sso_auth_states`, `sso_signin_proofs`,
  `sso_scim_group_links`, `sso_ldap_group_links`, `sso_saml_group_links`, `sso_oidc_group_links`, `sso_used_assertions`: closed by grants and by row-level security
  (9178 pattern), written and read only through the `sso_*` /
  `scim_group_*` SECURITY DEFINER doors.
- Settings `security.sso` (the live settings; the 8109 preset below is
  the seed only — its `scim_enabled` is ignored, the real SCIM gate is
  the external-integrations setting managed in Settings > Integrations).
  System Admin only, with a reason, step-up and If-Match; secrets are
  write-only and never returned.
- API `apps/api/src/sso/`: OIDC helpers (discovery, JWKS, RS256 verify,
  PKCE, state/nonce), `SsoService`, `SsoSettingsController`
  (`settings/sso`) and `SsoAuthController` (`auth/sso`).
- Web `Settings > Security > SSO` (`SsoSettings.tsx`): OIDC, redirect
  URIs, SAML, SCIM status, test connection.
- Tests: `apps/api/test/sso-settings.test.ts` (settings, SAML metadata import + enable + login redirect,
  SCIM Groups flow, LDAP off/incomplete refusals),
  `apps/api/test/saml-sso.test.ts` (valid signed assertion, unsigned/bad-signature/expired/wrong-audience refusals, group mapping, metadata parsing, AuthnRequest), `apps/api/test/ldap-signin.test.ts` (BER encoding, escaping, fake-safe
  refusals, search + bind and direct bind against a fake directory) and
  `apps/web/src/pages/settings/SsoSettings.test.tsx`.

## Preset (migration 8109)

The `security.m365_sso` setting holds the Entra preset: `enabled`,
`tenant_id`, the issuer template
`https://login.microsoftonline.com/{tenant}/v2.0`, per-door switches
(`oidc_enabled`, `saml_enabled`, `scim_enabled`), `jit_provision` and
`allowed_domains`. It is seeded disabled with an empty tenant, so
nothing can be activated from the seed.

SCIM deprovisioning covers the forms Entra ID sends: `PATCH
/scim/v2/Users/:id` with `active=false` (and reactivation with
`active=true`), `PUT` replace and `DELETE`. Disabling an account
revokes its live sessions (migration 8109).

## Activation checklist (admin, later)

1. Register the app in Entra ID; record tenant id and client id.
2. Configure OIDC (issuer from the template) in Settings > Security > SSO, with the client secret; for SAML, import the IdP metadata XML/URL there and register the SP metadata at the IdP.
3. Enable SCIM in Settings > Integrations with a secret token; enter
   the SCIM endpoint and token in Entra provisioning.
4. Set allowed domains, test with one account, then enable.

## LDAP directory sign-in (same carrier, migration 9632)

LDAP settings live in the same SSO settings (Settings > Security > SSO > LDAP directory), **off by default**, bilingual, with full settings: server address (`ldap://`/`ldaps://`, no credentials in the address), StartTLS, bind DN (empty = anonymous) with a write-only encrypted bind password, base DN, user filter containing `{username}`, username/email/display-name attributes, group base DN and group filter containing `{dn}`, timeout (500-30000 ms), TLS certificate verification, the bind mode, and the group-mapping switch with its group-name attribute. No secret is stored in the repository.

Sign-in is `POST /auth/sso/ldap/sign-in` (`{username, password}`, no session). Two bind modes, chosen in the settings: **search** (bind as the service account, search the base DN with the user filter, then bind as the found entry on a fresh connection) and **direct** (bind straight through the DN template containing `{username}`, then read that entry). An empty password is refused before any network call, and test/example addresses never get one (fake-safe). The username, email and display-name attributes map to the local account exactly like the OIDC callback: a first sign-in links by the directory email, an unknown address is created only when just-in-time provisioning is on and always as `pending_assignment`, allowed domains apply, and the session is the same proof-checked SSO session. When group mapping is on, the person's directory groups (`memberOf` plus the group search) map to local groups of the same name through `sso_ldap_group_links`: membership is replaced on each sign-in, a group SCIM owns is never touched, and a mapped group grants nothing by itself. Off or incompletely configured answers 403 before any network call; a wrong password, an unknown user and an unlinked account answer the same 401; an unreachable directory answers 502. Rate limiting is the local sign-in one (progressive per address, capped per identifier) and every attempt writes an audit row (a failure records only a hash of the user name). Enabling LDAP requires the address, then a base DN and user filter (search mode) or a direct-bind DN template; a bind DN also requires its password. `POST /settings/sso/test-connection` with `provider: "ldap"` performs one service-account bind and answers `ok: false` with a plain detail when LDAP is off, incomplete, unreachable or a test/example address; it never returns the password.

## Completion (batch D acceptance, same carrier)

Everything below is admin-data only: the admin enters the Entra/IdP data in
Settings > Security > SSO (and the SCIM token in Settings > Integrations),
tests, and flips the switches. No code, file or build-time switch is needed;
the Microsoft button on the sign-in page appears from the saved setting
alone (no mock substitute). Incomplete activation is refused with a 422
naming the exact missing field (tenant, client id, client secret, IdP SSO
URL, IdP entity id, IdP certificate, or an expired client-secret date).

- OIDC group mapping: with group sync on, the verified Entra `groups` claim
  maps to local groups through `sso_oidc_group_links` (mapping rows, or
  same-name when empty; SCIM-owned groups are never touched; a mapped group
  grants nothing by itself). An Entra groups overage keeps the current
  membership and audits `groups_overage` instead of guessing.
- Client-secret expiry date: recorded beside the write-only secret; the
  test connection refuses an expired secret and names the date otherwise.
- Test before activation, every carrier on the saved data: the OIDC test
  loads discovery and JWKS and presents the stored client secret to the
  provider token endpoint with a deliberately bogus code, so a wrong secret
  (or an unregistered redirect URI) fails the test, not the first sign-in;
  the SAML test drift-checks the metadata URL when one is set and otherwise
  probes the IdP SSO (and SLO) endpoints live over pinned https; the LDAP
  test binds live; the SCIM test decrypts and validates the stored token
  server-side (never returned) and counts what the list doors would return
  through the admin probe door, so it answers `ok` while SCIM is still off
  (the inbound doors themselves stay shut until activation). Every test
  result is recorded in the audit log (`sso_test_connection`).
- Whole-configuration delete: `DELETE /settings/sso` (reason, step-up,
  If-Match, audited `sso_settings_delete`) removes the settings row with
  every sealed secret and all pending login states; the off-by-default
  preset answers again (`is_set` false, version 0), nothing deleted can
  revive, and deleting when nothing is saved answers 409. Linked
  identities and the SCIM token (its own Integrations setting) stay.
- Public door: `GET /settings/sso/public` names only carriers that are on;
  a carrier that is off returns no availability flag, no button text and no
  login URL.
- Single logout: OIDC front-channel logout (`GET /auth/sso/oidc/sign-out`,
  issuer + sid stored at sign-in), OIDC RP-initiated logout
  (`GET /auth/sso/oidc/rp-logout`, signed-in: local sessions are revoked
  first, then the browser is sent to the provider end-session endpoint from
  discovery with the client id and the post-logout redirect URI shown in
  Settings for registration at the provider), SAML IdP-initiated SLO
  (`POST /auth/sso/saml/slo`, signed LogoutRequest verified against the IdP
  certificate; the SLO URL is imported from IdP metadata and the SP
  metadata advertises the SLO endpoint) and SAML SP-initiated logout
  (`GET /auth/sso/saml/sign-out`, signed-in: local sessions are revoked first,
  then the browser is sent to the IdP SLO URL with a deflated LogoutRequest
  naming the stored NameID). All revoke the person's live sessions and
  audit `sso_single_logout`; unsigned or foreign requests revoke nothing.
- Generic OIDC: the OIDC issuer URL setting (`oidc_issuer_url`) accepts any
  OIDC identity provider (https, public addresses only; private, link-local
  and localhost issuers are refused). Empty keeps the Entra tenant issuer.
  Discovery issuer must match the entered issuer exactly, endpoints and
  JWKS must be https public URLs, PKCE S256 and the authorization-code flow
  are required, and the id token is verified against that issuer (no Entra
  tenant claim is required for a generic issuer). Test, enable, disable and
  clear are the same settings doors; no environment variable or code change.
- LDAP private CA: the CA certificate setting (`ldap_ca_certificate`) is
  write-only, sealed at rest, never returned (only `ldap_ca_certificate_set`
  and its expiry are shown), and is used to verify LDAPS and StartTLS when
  the directory uses a private CA. Clearing it returns to the system roots.
  The LDAP test refuses an expired or unreadable stored CA certificate.
- Deprovisioning: SCIM `active=false` / DELETE disables the account and
  the 8109 trigger revokes its live sessions; group deactivation empties
  membership and never deletes rows.
- Identity acceptance hardening: the OIDC id token is verified only against
  the key its `kid` names (an unknown kid refetches the JWKS once for key
  rotation, then refuses), `nbf` and the multi-audience `azp` are checked,
  and the post-sign-in destination of the OIDC and SAML doors is an internal
  path only (external, protocol-relative and backslash destinations fall
  back to `/`). The LDAP identity link is keyed by the stable directory id
  (`entryUUID` on OpenLDAP, `objectGUID` on Active Directory) when the
  directory returns one, so a renamed login name neither breaks the link
  nor moves it; the configured username attribute is only the fallback.

## Packages 10/57 completion (999986)

- Catalog: one identity-owned SSO connector (`kind: sso`, capabilities
  OIDC/SAML/LDAP/SCIM/Passkeys) and one AAA connector (`kind: aaa`,
  capabilities RADIUS/TACACS+), both OFF by default; no second identity
  store, SCIM stays the external-integrations kind.
- Screens: Settings > Security > SSO carries OIDC, SAML, LDAP, SCIM
  status, Passkeys and the AAA (RADIUS/TACACS+) section, Arabic/English,
  OFF by default, secrets write-only.
- Test Connection works while a protocol is saved OFF and records the
  result in the database for the exact configuration fingerprint
  (SHA-256 incl. the sealed-secret envelope digest, so secret rotation
  invalidates a recorded pass). Enabling OIDC/SAML/LDAP/RADIUS/TACACS+,
  or changing one while enabled, is refused without a fresh (24h)
  recorded pass. Zero env fallback: secrets are sealed only.
- AAA: native RADIUS Access-Request (PAP hiding, Message-Authenticator,
  response-authenticator verification) over UDP and TACACS+ authen START
  (MD5-pad obfuscation, reply de-obfuscation) over TCP. The host must be
  on the allowlist (an empty allowlist refuses) before any packet leaves.
- SCIM Users/Groups paginate (`startIndex`/`count`, ListResponse with
  `totalResults`); field mapping lands through the one local door,
  deduped by `externalId`, conflicts refused, never merged.
- Complete delete: `DELETE /settings/sso` removes configuration, sealed
  secrets, recorded tests, identity links, states, proofs, group links
  and used assertions; `DELETE /settings/sso/aaa` removes one AAA
  protocol's configuration, sealed secret and recorded test. Users,
  groups and the audit log stay.
- Contract: `contracts/openapi.yaml` and the generated web
  `apps/web/src/api/schema.d.ts` carry every SSO/AAA/SCIM route above
  (public state, OIDC login/callback, SAML login/metadata/ACS, LDAP
  login, settings, test-connection, AAA get/save/test/delete, complete
  deletes, SCIM Groups CRUD + pagination).

- Completion hardening (same carrier): every Test Connection door records
  its result, SCIM included, and each fingerprint covers the whole
  non-secret configuration (attribute/group mapping, domains, JIT, URLs,
  bind mode; AAA allowlist and timeout), so changing any of it while
  enabled needs a fresh test. The AAA database gate compares the recorded
  fingerprint itself, not only ok/fresh. Complete SSO delete also removes
  every SAML IdP row (sealed certificates) and OIDC group links.
- SCIM pagination is unbounded (`count` absent returns everything) and
  field mapping carries core, enterprise-extension and custom scalar
  attributes namespaced (`custom_*`); local-owned fields (role,
  permissions, admin flags) can never be written by provisioning, core
  mapping wins conflicts, and a conflicting email/external_id pair is
  refused, never merged.
- AAA native surface: RADIUS Access-Request, Accounting-Request and
  attribute parsing; TACACS+ authentication, authorization and accounting
  requests. The probe retries 3 attempts with backoff (RADIUS retransmits
  the identical packet for server-side dedupe; replies from a source other
  than the allowlisted host are ignored; TACACS+ replies must carry an
  even sequence number). Exhaustion is the recorded failed test plus the
  audit row; no second queue/outbox is created — identity events stay on
  the audit log and the one automation outbox.
- Surfaces: the public SSO state (`GET /settings/sso/public`) is the one
  read the web and mobile sign-in screens render from (off carriers name
  nothing); identity reporting reads the audit log through Report Center
  governance, never a parallel identity report store. Relations:
  `sso_identities`/`sso_auth_states`/`sso_signin_proofs` link users and
  `saml_idps`; group links link `groups`; AAA/SCIM configuration lives in
  settings with sealed secrets only.
