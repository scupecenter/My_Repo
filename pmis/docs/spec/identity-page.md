# Identity page (Settings > Security > SSO)

One place for sign-in identity, on the single SSO stack (`sso-single-stack.md`,
migrations 9632 + 9633 + 9634). Everything is off by default; an admin enters the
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
   NameID format, email/display-name/first-name/last-name/groups attributes,
   group mapping, JIT with its domain rule, Enforce SSO, allowed domains,
   signed-assertion requirement, clock skew, Arabic label, sign-in order and
   sign-in button texts; the certificate fingerprint (SHA-256) and expiry are
   read from the saved certificate and shown, with an admin notification when
   expiry is within 30 days. Every field is editable after creation, and each
   provider has its own test connection
   (`POST /settings/integrations/saml/idps/:id/test-connection`, disabled
   providers included: completeness, certificate, metadata drift, live
   SSO/SLO endpoints). The sign-in page lists every enabled provider in
   sign-in order (`GET /auth/saml/providers`, `GET /auth/saml/sign-in/:id`);
   the sign-in state is bound to the provider that started it and the ACS
   refuses an unknown, disabled or mismatched issuer. Single logout runs per
   provider in both directions (the linked provider's SLO URL and NameID
   format; an IdP-initiated logout revokes only that provider's sessions).
   The default SAML button appears only when the single-IdP settings are
   actually ready, never beside a multi-IdP list. An IdP with linked
   accounts is disabled, never deleted.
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
  soft-deleted account is never linked or signed in. Consent is granted and
  withdrawn from the Identity panels (account search, provider, current state
  shown); granting consent to an account already linked to that provider is
  refused. Saves, deletions and consent changes notify the System Admins
  through the central notification unit.

## Allowed domains and JIT

`allowed_domains` names the domains a provider may provision. With
`jit_require_allowed_domain` on, an answer outside a non-empty list is
refused outright, and an empty list provisions nobody new (existing and
linked sign-in still works). With it off, sign-in and JIT are not
domain-bound and the list is documentation only.
