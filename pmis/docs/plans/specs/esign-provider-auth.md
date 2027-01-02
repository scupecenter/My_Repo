# E-signature provider auth + test-send (FT-39 audit gap #3)

Migration 12314, contract 0.15.12314. Off by default; a System Admin enables
e-sign in Settings > Security > Integrations. No credentials, tokens or URLs are
hardcoded anywhere: every value is admin-entered, the secret is stored encrypted
in `ext_integration_settings.secret_enc` and never returned (the read shows
`has_secret` only).

## What was missing

`sendEnvelope()` was one generic bearer POST: the stored secret went out as
`Authorization: Bearer` to `base_url + push_path`, whatever the provider was.
The `provider` field (`docusign`, `dropbox_sign`, `generic`) was stored but
nothing provider-specific followed from it — no account id, no OAuth fields —
and there was no way to check the credentials without sending an envelope.

## Settings (complete, all present, off by default)

| Field | Type | Required to enable | Notes |
|---|---|---|---|
| `enabled` | boolean | — | Off by default. Every door refuses while off. |
| `config.provider` | `docusign` / `dropbox_sign` / `generic` | no | Already stored (migration 4296); now drives the auth. |
| `config.base_url` | https URL | yes | Already required to enable (4296). |
| `config.push_path` | path | no | Already stored; default `/envelopes`. |
| `config.esign_account_id` | string 1–200 | yes when provider is DocuSign and the sign-in mode is not bearer | The DocuSign account ID / Dropbox Sign account ID. Sent with the envelope and recorded on test runs. |
| `config.esign_auth_mode` | `bearer` / `oauth_client_credentials` / `oauth_jwt` | no | Default `bearer` (current behaviour). |
| `config.esign_oauth_client_id` | string 1–200 | yes for either OAuth mode | The DocuSign integration key / OAuth client id. |
| `config.esign_oauth_token_url` | https URL | yes for either OAuth mode | The OAuth token endpoint. |
| `config.esign_oauth_scope` | string 1–300 | no | OAuth scope (default for the JWT grant: `signature impersonation`). |
| `config.esign_oauth_user_id` | string 1–200 | yes for `oauth_jwt` | The DocuSign user id (GUID) the JWT grant impersonates. |
| `config.esign_userinfo_url` | https URL | no | The endpoint test-send validates against (see below). |
| `secret` (16–500 chars) | string or JSON envelope | yes | Plain text is the provider API key / bearer token. A JSON envelope `{"api_key", "oauth_client_secret?"}` holds the API key plus the OAuth client secret (or the RSA private key for the JWT grant) when an OAuth mode needs both. Same envelope idea as Team chat (migration 9619). |

Enabling also requires a secret (shared DB rule: `ext_setting_save`).

## Provider auth (how each mode authenticates)

- `bearer`: generic providers keep `Authorization: Bearer <token>`. Dropbox
  Sign takes HTTP Basic with the API key as the username
  (`Basic base64(api_key + ":")`), which is what its API expects. DocuSign
  takes the bearer access token.
- `oauth_client_credentials`: the API POSTs the token URL
  (`grant_type=client_credentials`, client id + client secret, optional scope)
  and uses the returned access token as a bearer token.
- `oauth_jwt` (DocuSign only; Dropbox Sign has no JWT grant, so saving it for
  Dropbox Sign is refused with 422): the API signs an RS256 JWT
  (`iss` = client id, `sub` = configured user id, `aud` = token-URL origin,
  1 hour) with the client secret as the RSA private key and exchanges it with
  the `jwt-bearer` grant. A bad key is reported as
  `provider signing key cannot be read` before any network call.
- `sendEnvelope()` posts to the same admin-configured `base_url + push_path`
  with the same envelope body, plus `provider` and `account_id`. A provider
  failure still keeps the draft with the error (`esign_mark_sent`, unchanged).

Boundary, stated plainly: the envelope body carries the document as a
`document_ref`, as before — no document bytes exist in the envelope record, so
no provider document-upload shape is modelled. A provider that needs the file
itself is reached through the admin-configured `push_path` adapter, as today.

## Test-send

- `POST /integrations/esign/test-send` (admin, `reason`, audited) resolves the
  provider auth exactly as `sendEnvelope()` does, then GETs the validation
  endpoint and records the run in `esign_test_runs`. No envelope is created,
  no document is sent.
- Validation endpoint: the configured `esign_userinfo_url`, else DocuSign
  `{token-URL origin}/oauth/userinfo`, else Dropbox Sign
  `https://api.hellosign.com/v3/account`. Generic providers have no default and
  need an explicit `esign_userinfo_url`; without one the run is recorded failed
  with `no validation endpoint configured for this provider`.
- `GET /integrations/esign/tests` lists the runs (latest 200, newest first).
- A run records: `provider`, `auth_mode`, `account_id` (the configured id, or
  the id the provider answer returns — DocuSign `accounts[0].account_id`,
  Dropbox Sign `account.account_id` — as evidence next to it),
  `endpoint_host` (host only, never a URL carrying a secret or token), `ok`,
  `error` (failure class only: `provider answered N`, `provider request
  failed`, `provider URL refused: …`, `provider returned no access token`,
  `provider signing key cannot be read`, `no validation endpoint configured
  for this provider`). No secret or token is ever returned or logged.
- The test runs before activation and after it: off or unconfigured e-sign is
  probed exactly as stored and the run is recorded (a nothing-configured run
  is recorded failed, never a 403 for being off). The trust services are
  tested independently of the provider, so a trust-only setup (no provider)
  tests and enables on its own; sending still needs a provider base URL and
  secret. A bad reason answers 422; a viewer is refused before any probe.

## Links and relations

- `esign_test_runs` (new table): `provider`, `auth_mode`, `account_id`,
  `endpoint_host`, `ok`, `error`, `tested_by`, `created_at`. Guarded by the
  `ext_guarded()` trigger, RLS definer-only (9178 pattern), data-reset KEEP.
- A run links to the setting by `provider` + `auth_mode` + `account_id` (the
  values the admin entered; no foreign key to `ext_integration_settings`, so a
  settings change never blocks the test history) and to the provider account
  named in the provider answer when one is returned. No foreign key to
  `esign_envelopes`: a test-send validates credentials, it does not send an
  envelope.
- `esign_envelopes` is unchanged. The provider callback is unchanged.

## Triggers

- Test-send is the single firing point (the audited admin endpoint above). No
  silent auto-test is wired into any flow; no background job is added.
- Outbound sends still fire only from `POST
  /integrations/esign/envelopes/{envelope_id}/send`.

## Input

- Test-send: the stored esign setting (enabled, config, decrypted secret
  envelope) plus the admin reason.
- Send: the draft envelope plus the stored setting, as before.

## Output

- Test-send: one `esign_test_runs` row, returned to the caller (`ok` true or
  false with the error when failed).
- Send: the envelope row, `sent` or still `draft` with `last_error`, as before.
- Settings read: the config (with the new fields) and `has_secret`, as before;
  the secret itself is never returned.

## Web

- Hooks `useEsignTests` / `useEsignTestSend` (`api/settings.ts`) and the
  allowlist rows (`mocks/realApi.ts`) are in place; i18n keys `extint.*`
  (provider, account id, sign-in mode, OAuth fields, test-send labels) are in
  `en.json` / `ar.json`. The Settings page renders the esign fields from its
  `KIND_FIELDS` map (the page itself lives in #3882–#3886; this PR does not
  rebuild it): the merge adds an `esign` entry there with
  `provider` (select: docusign / dropbox_sign / generic), `base_url`,
  `esign_account_id`, `esign_auth_mode` (select: bearer / oauth_client_credentials
  / oauth_jwt), `esign_oauth_client_id`, `esign_oauth_token_url`,
  `esign_oauth_scope`, `esign_oauth_user_id`, `esign_userinfo_url`, plus a
  test-send button calling `useEsignTestSend` and the run list from
  `useEsignTests`.

## Trust activation (2026-12-19, quota 3)

Certificates, RFC 3161, PAdES, CAdES and OCSP/CRL ride this carrier and the one
document-esign engine: CA/intermediate PEM bundles, TSA URL + policy OID, OCSP
responder and CRL URLs, and the require-chain/timestamp/OCSP/CRL switches are
entered in Settings > Integrations > E-sign. TSA/OCSP credentials are fields of
the same sealed secret envelope (`tsa_username`, `tsa_password`,
`ocsp_username`, `ocsp_password`); clear-secret wipes them with the provider
secret and disabling the card deactivates everything. An unreadable PEM bundle
is refused on save, and enabling with a require-chain/timestamp/OCSP/CRL
switch without the data it enforces is refused, so activation cannot pass and
fail later. Test-send probes each configured service server-side (CA
parse/expiry, the real PAdES/CAdES engine self-test, TSA token imprint binding,
OCSP certificate status, CRL signature) and fails closed for a required
service. On landing, a signed PDF is PAdES-verified and an attached-CMS
(.p7s) copy is CAdES-verified, each only when its Settings switch is on; every
require_* switch is then enforced (chain to the entered anchors, timestamp
token, OCSP good, CRL signature/not-revoked/in-date) and a failure leaves the
landing pending for a Settings fix instead of claiming verification. The
card's full delete (`DELETE /settings/integrations/external/{kind}`) wipes the
config, the sealed secret and, for e-sign, every adapter config/secret, read
back so nothing resurrects; envelope/test history stays as audit evidence.

Authenticity is verified, not read: an OCSP answer must bind the signer
leaf/issuer in its CertID and carry a signature verifying under the issuer
or a responder certificate it issued; a TSA token must carry a verifying
CMS signature chaining to the entered anchors (so require-timestamp also
requires the CA bundle at activation); a required signature timestamp token
on a landed PAdES/CAdES copy must imprint-bind the signature value and
verify the same way. A provider base URL without its sealed secret cannot
be enabled and fails test-send. The card carries every entered field,
including the signed-copy download/void/reminder paths and the webhook
timestamp tolerance, and shows PAdES/CAdES verification on unless the admin
switches it off.
