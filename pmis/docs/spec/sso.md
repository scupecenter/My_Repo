# SSO sign-in with OpenID Connect (spec, N-065, part of the security section)

Status: built in this PR (migration 0906, mirror `db/sql/906_sso.sql`, contract 0.15.906).

## Requirement
An organization signs its people in with its own identity provider (Entra ID or any OIDC issuer). Optional, off by
default, configured in Settings; the local sign-in is unchanged and stays the fallback.

## What is reused
- The guarded-setting pattern (settings triggers, `settings_etag`, reason / If-Match / change-only, audited
  `admin_set_*`): `security.sso` with `sso_state`, `sso_public`, `admin_set_sso` (audit `sso_update`, the secret as
  `has_secret`, never the envelope).
- The envelope encryption of two-factor (`encryptSecret` / `decryptSecret`, `TOTP_ENC_KEY`): the client secret is
  encrypted by the API before it is stored; reads show only `has_secret`.
- The `auth_pending` pattern for the one-time server-side attempt state: `oidc_states` (SHA-256 of the state, nonce, The table has RLS enabled with no policy on purpose: it is owned by `pmis_identity_owner`, and only that role's doors (`oidc_state_*`, `auth_session_create`) reach it.
  validated `return_to`, the registry email server-side only, 10 minutes, single use).
- `auth_session_create` (0014) gains the OIDC proof (a consumed state for the user's email in the same minute), like the
  recent-password proof of the local sign-in. `AuthMethod` gains `oidc`.
- The 0904 sign-in block pauses SSO sign-ins for everyone except a System Admin too (read tolerates the setting being
  absent on a deploy where 0906 lands first).
- The public-read pattern of the sign-in page (cached 30 seconds, rate limited per address): `GET /settings/sso/public`.

## Endpoints (contract 0.15.906)
- `GET /settings/sso` (`getSso`, System Admin only) and `PUT /settings/sso` (`setSso`; reason, step-up, If-Match,
  change-only, audited; turning it on needs an https issuer URL and a client id; empty `client_secret` keeps the stored one).
- `GET /settings/sso/public` (`getSsoPublic`, no session): `enabled` and the button texts only.
- `GET /auth/sso/login` (`authSsoLogin`, no session): 302 to the issuer's authorize URL; the attempt state is created
  server-side; `identifier` reaches the provider as `login_hint` only when it is email-shaped (ADR 0002 section 9b).
- `GET /auth/sso/callback` (`authSsoCallback`, no session): consumes the state (a replay never gets a session), exchanges
  the code (`client_secret_post`), verifies the RS256 identity token against the issuer's JWKS (signature, issuer,
  audience, expiry, nonce), refuses a different account email (`callback_account_mismatch`), provisions a first sign-in
  by email as `pending_assignment` (`oidc_user_upsert`), sets the session cookie (`auth_method` `oidc`), 302 to the app.

## Web
- Settings > Security > SSO (System Admin only): the switch, issuer URL, client id, the write-only secret field (the read
  says whether one is stored; an empty field keeps it), scopes, the button texts in English and Arabic. Save needs a
  reason and a step-up; an edit draft is guarded by the unsaved-changes guard.
- The sign-in page shows the SSO button while SSO is on (from `GET /settings/sso/public`), with the configured text or
  the default; it starts the flow at `GET /auth/sso/login`.

## Choices (recorded in the PR body)
- A second sign-in door next to the local one, never a replacement: turning SSO off stops new SSO sign-ins; active
  sessions are untouched.
- The identity token check is hand-rolled on node crypto (RS256 against the issuer JWKS): no new dependency.
- The older `/auth/login` and `/auth/callback` contract entries (the deferred Entra-only design) remain unimplemented;
  `/auth/sso/*` is the shipped, issuer-general flow.

## Not in scope
The staff-registry employee-ID link on first SSO sign-in (the registry resolution does not exist on the server; the
account lands as `pending_assignment` like an invited account before assignment); SCIM provisioning; single logout;
the MFA policy for SSO accounts (the provider asserts the identity; a workspace-side MFA rule for SSO sessions is its
own item).

## Security review changes (review of S-1, S-9 and N-065)
- PKCE (S256): the code verifier is derived from the state with the server key (no extra column); the authorize URL carries the challenge and the token exchange the verifier.
- Verified email only: `email_verified=false` is refused. A missing claim is accepted only for a tenant-specific Microsoft Entra issuer; every other issuer must send `email_verified=true`.
- New accounts: the first SSO sign-in creates an account (status `pending_assignment`, no roles) only for an email domain on the API setting `SSO_ALLOWED_DOMAINS` (comma list). With the setting empty (default) SSO signs in existing accounts only.
- The callback binds the verified email to the consumed state (`oidc_state_finish`); the session proof of `auth_session_create` reads that row, so an SSO sign-in without an identifier on the form works and a mismatch never gets a session.
- Two-factor for System Admins (S-1, `security.mfa_admins`): while it is on, a System Admin signs in with SSO only when the identity token carries a multi-factor claim (`amr` has mfa, otp, hwk or fido). Otherwise the local sign-in (with its own two-factor) is the door.
- Session limits (S-9) apply: the session is created by the same `SessionService`. The local sign-in and the local System Admin stay available whatever the provider does.

## Identity binding and consent (migration 9351)

An OIDC account is bound by issuer and subject: `users.oidc_issuer` with the subject in `users.m365_object_id`. At a callback `oidc_user_upsert` takes the token's `iss`:
1. a bound (issuer, subject) signs the account in (a legacy subject without an issuer is stamped with the issuer on its next sign-in);
2. an existing account links by its verified email claim only when a System Admin allowed it (`PUT /settings/sso/users/{user_id}/link`, step-up, audited `oidc_link_allow`; `users.oidc_link_allowed`, spent at the link) and it is not bound to another identity; the door writes the audit row `oidc_link` itself (the callback has no signed-in actor);
3. otherwise a new account is created only for a domain on the allowed list (audit row `oidc_provision`).
A System Admin account is refused on every branch (it signs in locally with step-up). The state doors run only under a signed job context: `oidc_state_create` under `oidc_start`; `oidc_state_load`, `oidc_state_consume`, `oidc_state_finish` and `oidc_user_upsert` under `oidc_callback` (`inSsoDoor`, 5-minute flow proof). Tests: `sso-doors-hardening.test.ts`, `sso-callback-door.test.ts`.

## Integration doors gate (migration 9417)
`saml_assertion_seen` is internal to the SAML ACS: it runs only under the signed `saml_callback` job context, which the ACS starts for the replay probe (the same context `saml_link_user` needs). `esign_mark_sent` requires the e-signature integration on and write rights (as `esign_create`). `sync_event_mark` requires a System Admin with a step-up (as `sync_event_outbound`) and only marks a queued outbound event. The sync push is an authenticated request, not a worker, so an actor check replaces a job context there.
