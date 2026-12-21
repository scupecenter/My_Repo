# Identity page (Settings > Security > SSO)

One place for sign-in identity, on the single SSO stack (`sso-single-stack.md`,
migrations 9632 + 9633). Everything is off by default; an admin enters the
provider data, tests the connection, then activates — no code afterwards.

## Panels

1. **Microsoft 365 preset** — the Entra ID tenant, issuer template and which
   carriers it is meant for (OIDC, SAML, SCIM), JIT and allowed domains.
   `GET`/`PUT /settings/m365-sso` (System Admin, reason, step-up, If-Match,
   audited `m365_sso_update`). The preset merges into the full SSO settings
   (`security.m365_sso`, a guarded key) and never touches a sealed secret.
2. **OIDC** — Entra ID or a generic issuer, client id and write-only secret
   with expiry, scopes, group sync/mapping, allowed domains, JIT.
3. **SAML** — the SP half (entity id, ACS URL, switch) plus as many identity
   providers as the company uses. Each IdP carries its own label, entity id,
   SSO/SLO URLs, sealed signing certificate (or metadata XML/URL import),
   NameID format, email/display-name/groups attributes, group mapping, JIT
   with its domain rule, Enforce SSO, allowed domains, signed-assertion
   requirement, clock skew and sign-in button texts. The sign-in page lists
   every enabled provider (`GET /auth/saml/providers`,
   `GET /auth/saml/login/:id`); the ACS picks the IdP by issuer. An IdP with
   linked accounts is disabled, never deleted.
4. **SCIM** — status, endpoint and test here; the bearer token itself is
   edited in Settings > Integrations > External, so it has exactly one writer.

`GET /settings/sso/identity` returns the four panels in one read.

## Enforce SSO and consent linking

- **Enforce SSO** (global, or per SAML IdP): an account linked to single
  sign-on can no longer sign in with a local password; the refusal is the
  same 401 as a wrong password. System Admin and break-glass accounts are
  never blocked, and enforcement needs a carrier on first.
- **Admin-consent linking** (on by default): an existing account links by
  verified email only after a System Admin allows it
  (`PUT /settings/sso/users/:user_id/link`, step-up, reason, audited,
  one-time per provider, cleared when the link is made). Just-in-time
  provisioning still only creates a new `pending_assignment` account, and a
  soft-deleted account is never linked or signed in.
