# Settings > Security > Identity (GAP2-05, migrations 8910, 9202, 9348; contract 0.15.9348)

One page for every way people sign in or are provisioned. Panels:

| Panel | Source | Who changes it |
| --- | --- | --- |
| Microsoft 365 / Entra ID preset | `GET/PUT /settings/m365-sso` (new) | System Admin, reason, step-up, If-Match |
| OpenID Connect | `GET/PUT /settings/sso` (existing, `SsoSettings`) | System Admin |
| SAML service provider and IdPs | `/settings/integrations/saml` (existing) | System Admin, step-up (9202) |
| SCIM | `/settings/integrations/external/scim` (existing) | `admin.settings` edit |

## The m365 door (migration 8910)
- `m365_sso_state()`: read. System Admin or `admin.settings` view or edit. Returns `config`, `version` (settings_etag), `updated_at`, `can_edit`.
- `admin_set_m365_sso(jsonb, text, integer)`: change. System Admin only. Reason of 3+ characters, `If-Match` version, validation (a tenant is needed while on; a carrier can be chosen only while on), a change that equals the current value is 409, audited `m365_sso_update`.
- Both: owner `pmis_definer`, `REVOKE ALL FROM PUBLIC`, `EXECUTE` to `pmis_definer` and `pmis_app`. No permission key, no table grant, no role change. The seed value of `security.m365_sso` (off, from 8109) is not changed.
- The preset records the choice only. It does not switch a sign-in carrier on by itself; each carrier keeps its own panel and guards. Local sign-in stays the fallback.

## UI
Route `/admin/settings/security/identity` (admin only), file `pages/settings/SignInIdentity.tsx`, hooks `api/identity.ts`, i18n `identityPage.*` (EN and AR), mock handlers `mocks/handlers.identity.ts`. Panels stack to one column on a phone.
The existing branding page `Settings > Screens > Identity` is unchanged.

## Data reset
No new table. The setting row lives in `app_settings` (already covered).

## Guard
Before-insert, update and delete triggers `b_settings_m365_sso*` (function `settings_guarded_keys`, as 8066 does for `wiki.pages`) refuse any writer outside the door path. Only `admin_set_m365_sso` (owner `pmis_definer`) changes the row.

## SAML and OIDC hardening (migrations 9202, 9348; review items P-H2, P-L2)
- The four SAML administration doors (`admin_set_saml_sp`, `saml_idp_save`, `saml_idp_delete`, `admin_allow_saml_link`) took any delegation covering `admin.settings` edit. SAML decides how every account signs in, so the functions now refuse anyone who is not a System Admin (`app_actor_is_system_admin`), the service asks for a fresh step-up on all four routes (401 `step_up_required` without one), and `admin_allow_saml_link` refuses a System Admin account as its target: a System Admin always signs in locally.
- The public SAML answers are rate-limited per IP (30/minute: providers, metadata, login start; the ACS kept its own limiter).
- `saml_idps_public_json` answers id and label only; the entity id of a provider is no longer public (the ACS matches the Issuer against `saml_idp_for_issuer` as before).
- `saml_link_user` keeps the 9336 gate (signed `saml_callback` job context via `inSsoDoor`, plus a fresh accepted assertion within 5 minutes). The OIDC doors stay exactly as 9336 left them; this PR does not redefine them.
- An OIDC token without `email_verified: true` is refused for every issuer; the exception for a tenant-specific Microsoft Entra issuer is removed.
- The SAML XML parser checks every `&` in an attribute or text value, not only the first: a valid entity no longer hides an unknown one.
- No table, no permission key, no role. Two doors move owner: `admin_allow_saml_link` and `saml_link_user` read and write `users`, a table `pmis_definer` may only read, so 4264 left them unable to run (found testing this branch); they move to `pmis_identity_owner`, the role behind the `idm_*` doors (0009), with EXECUTE unchanged (`pmis_definer`, `pmis_app`), and `pmis_identity_owner` gains SELECT on `saml_idps` (the link door reads the provider row). The link door's audit rows (`saml_link`, `saml_provision`) are written by the door itself with the linked account as actor: the ACS answers an assertion, not a signed-in session, so `log_audit_write` would refuse the missing actor (the 0009 idm pattern), and `pmis_identity_owner` reads `saml_used_assertions` (SELECT) for the session proof. `auth_session_create` learns the SAML sign-in: 4264 put `saml` in the `AuthMethod` enum but never extended the session door, so the ACS could never finish a sign-in. The proof mirrors the OIDC branch: the account is linked to an IdP and that IdP consumed an assertion in the last minute (`saml_used_assertions.seen_at`), plus the `security.signin_block` pause; the ACS applies the signing-in user's context before creating the session (the same shape the OIDC callback uses). No 0908 S-1 check: the assertion carries no MFA claim on this path, and a System Admin never links.
- The OIDC state doors (`oidc_state_create` needs the signed job `oidc_start`; `oidc_state_load` and `oidc_state_consume` need `oidc_callback`) and the existing finish/upsert doors all run under `inSsoDoor`. No SSO door signs a System Admin account in: `oidc_user_upsert` refuses it, `saml_link_user` refuses it on the subject-match branch too (a System Admin signs in locally, with step-up). `app_grants.sql` revokes all direct rights of `pmis_app` on `oidc_states` and `saml_used_assertions` (the blanket grant would otherwise hand them back). Not in this change: binding the OIDC account by (issuer, subject) instead of email needs a signature change and a consent flag; reported for a decision.
