# Microsoft 365 / Entra ID SSO and SCIM

Status: OIDC sign-in and SCIM provisioning are implemented (migration
9632) and **off by default**; activation is on hold until the Entra
app-registration data (tenant id, client id, client secret, SCIM secret
token) is provided and an admin turns it on. Local sign-in stays the
fallback. SAML sign-in is NOT implemented yet (9632 boundary): only its
settings surface and the SP metadata exist; the ACS always refuses.

## Carriers (no duplicates)

- OIDC sign-in (Entra is a tenant-specific OIDC issuer): the SSO carrier
  with PKCE, verified-email and allowed-domain rules, Settings > Security
  > SSO, off by default.
- SAML 2.0 sign-in: boundary — the settings surface and the SP metadata
  (`GET /auth/sso/saml/metadata`) exist so the app can be registered in
  Entra; the ACS (`POST /auth/sso/saml/acs`) always refuses and
  `saml_enabled` cannot be turned on, because no SAML response validation
  exists yet. Follow-up: choose a SAML library, then lift the door guard
  and implement the ACS.
- SCIM 2.0 provisioning/deprovisioning: the external-integrations carrier
  (`/scim/v2/Users`, `/scim/v2/Groups`), off by default, bearer secret
  stored encrypted and never returned. Provisioned accounts land as
  `pending_assignment`; SCIM never grants access by itself.

## Migration 9632

- Tables `sso_identities`, `sso_auth_states`, `sso_signin_proofs`,
  `sso_scim_group_links`, `sso_ldap_group_links`: closed by grants and by row-level security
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
  URIs, SAML surface, SCIM status, test connection.
- Tests: `apps/api/test/sso-settings.test.ts` (settings, SAML boundary,
  SCIM Groups flow, LDAP off/incomplete refusals),
  `apps/api/test/ldap-signin.test.ts` (BER encoding, escaping, fake-safe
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
2. Configure OIDC (issuer from the template) in Settings > Security > SSO, with the client secret. SAML stays off until its follow-up lands.
3. Enable SCIM in Settings > Integrations with a secret token; enter
   the SCIM endpoint and token in Entra provisioning.
4. Set allowed domains, test with one account, then enable.

## LDAP directory sign-in (same carrier, migration 9632)

LDAP settings live in the same SSO settings (Settings > Security > SSO > LDAP directory), **off by default**, bilingual, with full settings: server address (`ldap://`/`ldaps://`, no credentials in the address), StartTLS, bind DN (empty = anonymous) with a write-only encrypted bind password, base DN, user filter containing `{username}`, username/email/display-name attributes, group base DN and group filter containing `{dn}`, timeout (500-30000 ms), TLS certificate verification, the bind mode, and the group-mapping switch with its group-name attribute. No secret is stored in the repository.

Sign-in is `POST /auth/sso/ldap/login` (`{username, password}`, no session). Two bind modes, chosen in the settings: **search** (bind as the service account, search the base DN with the user filter, then bind as the found entry on a fresh connection) and **direct** (bind straight through the DN template containing `{username}`, then read that entry). An empty password is refused before any network call, and test/example addresses never get one (fake-safe). The username, email and display-name attributes map to the local account exactly like the OIDC callback: a first sign-in links by the directory email, an unknown address is created only when just-in-time provisioning is on and always as `pending_assignment`, allowed domains apply, and the session is the same proof-checked SSO session. When group mapping is on, the person's directory groups (`memberOf` plus the group search) map to local groups of the same name through `sso_ldap_group_links`: membership is replaced on each sign-in, a group SCIM owns is never touched, and a mapped group grants nothing by itself. Off or incompletely configured answers 403 before any network call; a wrong password, an unknown user and an unlinked account answer the same 401; an unreachable directory answers 502. Rate limiting is the local sign-in one (progressive per address, capped per identifier) and every attempt writes an audit row (a failure records only a hash of the user name). Enabling LDAP requires the address, then a base DN and user filter (search mode) or a direct-bind DN template; a bind DN also requires its password. `POST /settings/sso/test-connection` with `provider: "ldap"` performs one service-account bind and answers `ok: false` with a plain detail when LDAP is off, incomplete, unreachable or a test/example address; it never returns the password.
