# Microsoft 365 / Entra ID SSO and SCIM

Status: implementation complete and **off by default** on the existing
carriers; activation is on hold until the Entra app-registration data
(tenant id, client id, client secret or certificate, SCIM secret token)
is provided and an admin turns it on. Local sign-in stays the fallback.

## Carriers (no duplicates)

- OIDC sign-in (Entra is a tenant-specific OIDC issuer): the SSO carrier
  with PKCE, verified-email and allowed-domain rules, Settings > Security
  > SSO, off by default.
- SAML 2.0 sign-in: the SAML carrier, per-IdP configuration with JIT
  provisioning off by default, SP disabled by default.
- SCIM 2.0 provisioning/deprovisioning: the external-integrations carrier
  (`/scim/v2/Users`, `/scim/v2/Groups`), off by default, bearer secret
  stored encrypted and never returned. Provisioned accounts land as
  `pending_assignment`; SCIM never grants access by itself.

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
2. Configure OIDC (issuer from the template) or SAML in Settings, with
   the client secret / signing certificate.
3. Enable SCIM in Settings > Integrations with a secret token; enter
   the SCIM endpoint and token in Entra provisioning.
4. Set allowed domains, test with one account, then enable.
