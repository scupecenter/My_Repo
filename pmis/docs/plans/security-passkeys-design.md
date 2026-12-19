# S4: passkeys (WebAuthn) as an optional second step - design (draft)

Status: built since this design was written (checked against main 2026-12-04): `db/sql/293_passkeys.sql` and the passkey second-step routes in `apps/api/src/auth/auth.controller.ts`. This file keeps the design record. Original status: design only. No code in this PR yet. Reserved numbers: migration 0294+, contract 0.15.194+ (re-check live before the first code push).

## Goals and hard rules
- Opt-in and off by default. A System Admin enables it in Settings > Security (setting `security.passkeys`). Nothing changes for anyone until then.
- Never forced. A user registers a passkey only from their own profile. No forced enrollment, no "enforce" switch in this slice.
- No lockout. Passkeys are an additional way to satisfy the second step, never the only way. Password, existing TOTP two-factor and its backup codes keep working. Admin can remove any user's passkeys (audited), and the System Admin recovery path of S3 is untouched.
- Existing sessions and logins unchanged. No existing permission widened. No data deleted.
- No secrets in plain text: only public keys, credential ids and sign counters are stored. Challenges are random, single-use, expire in 5 minutes, and are stored hashed.
- Rate limits and an audit row on every action (register, remove, sign-in success and failure, setting change). security_log reuses existing event names with a detail field (closed CHECK set).
- Real enforcement in the database: the sign-in door (`auth_session_create`) keeps the pass-row model of S3. A passkey assertion creates the same kind of pass row, verified server-side.

## Dependency approach (decided by Main: use the vetted library)
`@simplewebauthn/server` pinned to the exact version 14.1.0 (MIT, Node >=22 like our CI NODE_VERSION 22; works from our CommonJS build through Node 22 require of ESM, verified). It is isolated behind one thin module `src/security/webauthn.ts` (four functions) so it can be swapped. We request no attestation, require user verification, and allow ES256 and RS256 only. Vector tests use a software authenticator built in the test (wrong challenge, origin, rpId, missing UV, counter replay and rollback, bad signature, another account's key all fail).

## Data model (new tables must be classified KEEP in data_reset_plan() by an in-place patch, plus GRANT SELECT, UPDATE to pmis_reset_owner)
- `user_passkeys`(id, user_id, credential_id unique, public_key, alg, sign_count, transports, label, created_at, last_used_at, revoked_at, revoked_by). Rows are revoked, never deleted.
- `passkey_challenges`(id, user_id nullable, purpose register|authenticate, challenge_hash, expires_at, used_at).
- RLS and security-definer doors like 0290-0293: `passkey_register_begin/finish`, `passkey_auth_begin/finish`, `passkey_revoke`, `admin_passkey_revoke(user, reason)`.

## API and UI
- `GET/PUT /settings/passkeys` (admin, step-up, If-Match). `GET /me/passkeys`, register begin/finish, rename, revoke (own, step-up). `POST /auth/local/passkey/options|verify` as a second-step alternative beside TOTP. `DELETE /users/{id}/passkeys` (admin, reason, audited).
- Web: Settings > Security card; profile section "Passkeys" (add, name, remove); a "Use a passkey" button on the second-step screen, only when enabled for that account. Arabic RTL and English.

## Base URL as a setting (9634, contract 0.15.9634)
The toggle refused to turn on (409) unless the server environment set `APP_BASE_URL` (https), and the setting page had nowhere to enter the address. The address is a setting now, stored in `security.passkeys` as `base_url` (null = not set): the relying party reads the stored address first and `APP_BASE_URL` second (`passkey_base_url()`; the API resolves the order). The field is on Settings > Security > Passkeys, next to the toggle: https (http for localhost only), a trailing slash dropped, blank clears it back to the server address, an unusable address is refused with a plain error. Turning passkeys on still needs a usable address from either source; off by default is unchanged; the mail links keep reading `APP_BASE_URL` from the environment only. Writes go through `admin_set_passkeys` (System Admin, reason, step-up, If-Match, audited `passkeys_update` with the address before and after); the three-argument form stays and keeps the stored address. No new table, trigger, permission key or role.

## Self-review: lockout paths
1. Lost device: password plus TOTP or backup codes still work; if none, an admin removes the passkey (audited) and the user signs in as before. Passkeys never replace the password.
2. Admin disables the setting: passkey sign-in stops being offered, nothing else changes, rows are kept, and re-enabling restores them.
3. Last credential removal: always allowed, since passkeys are optional. If a user has no other second step and the admin has enforced two-step (existing feature), removal is refused while a passkey is the only step, to avoid a silent downgrade to none.
4. System Admins stay reachable through the S3 recovery path.

## Self-review: downgrade paths
1. An attacker cannot choose a weaker step: when a user has a passkey, sign-in offers it, but the TOTP path stays the same strength it is today, so there is no new weaker path. Passkey registration needs step-up (password) so a stolen session cannot silently add a credential.
2. Sign counter rollback or credential reuse across accounts is rejected and logged.
3. Challenge replay: single use, 5 minutes, bound to user and purpose.
4. Origin or rpId mismatch fails closed. Misconfigured rpId disables the feature rather than accepting any origin.
5. Admin revoke and user revoke are both audited, and revocation takes effect on the next sign-in; existing sessions are not killed (unchanged rule).

## S3 coverage list (places the second step applies, from the S3 sign-in work)
Local password sign-in second step (same door as TOTP) is the only place a passkey applies. Covered: local sign-in, new-device code flow interplay (passkey satisfies the second step, new-device code stays a separate gate). Excluded with reason: M365 (SSO) sessions, because identity and MFA are owned by Microsoft; API tokens and service accounts, because they have no interactive step; step-up re-auth, which stays password-based in this slice to avoid widening what satisfies it.

## Plan
1. This design (draft PR). 2. Verifier plus tests with vectors. 3. DB doors and migration. 4. API. 5. Web. 6. Full tests, coverage checklist, mark ready.

Identity acceptance (2026-12-19): the relying-party name shown by the authenticator comes from the one display-name source — the manager-set product name (`ui.product_name`, read through `ui_product_name_public()`), falling back to the default display name derived from the single system identifier. The legacy hard-coded name is gone; `rpId` and origins still derive only from the configured workspace address.

The live test (`POST /settings/passkeys/test-connection`) needs settings edit, not view, plus step-up: the caller makes the server request an address. Every public probe request is pinned to the addresses that passed the public-address check in the same attempt (no DNS-rebinding window), the discovery body is capped at 64 KiB while it streams, the root body is discarded unread, redirects are never followed, and a localhost address is refused in production. Every result, success or honest failure, is recorded in the audit log (`passkeys_test_connection`, through the `passkey_test_audit` door, which repeats the edit check) with no secret.

The whole setting can be deleted (`DELETE /settings/passkeys`, door `admin_delete_passkeys`, migration 9634): System Admin, reason, step-up and If-Match; the row itself goes — switch and stored address together — so the setting reads as never set (off, no stored address, `updated_at` null), the deleted address does not resurrect, deleting when nothing is set is 409, and registered passkeys are kept. Audited `passkeys_delete` with the value before. The screen offers it next to Save whenever a setting is stored.
