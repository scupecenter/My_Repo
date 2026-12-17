# Generic Connect framework — secret vault, OAuth, connection test (migration 12410)

One framework for every external program (Slack, Zoom, Teams, Microsoft and
any later connector), so each program is data + activation only:

- **Admin activation only.** Settings > Integrations > Connections: the System
  Admin enters key, provider, display name, auth type, base URL, test path,
  OAuth client data and the secret, then enables. Connections are OFF by
  default; enabling requires the credential for the auth type. No code change
  per program.
- **Secret vault with rotation.** Secrets and OAuth tokens are stored only as
  `v2:<keyId>:v1:<AES-256-GCM envelope>` with the connection key as
  authenticated data, under the deployment master key ring (`FILE_ENC_KEY`
  active + `FILE_ENC_OLD_KEYS` while rotating). Reads accept any ring key;
  `POST /settings/integrations/connections/:key/rotate-secret` rewraps stored
  envelopes under the active key without re-entry. Legacy `v1:` ext secrets
  stay readable for adoption. No read returns a secret or token.
- **Generic OAuth 2.0 + PKCE.** `POST :key/oauth/start` returns the provider
  authorize URL (state single-use, hashed at rest, 10-minute expiry; code
  verifier vault-encrypted). Public `POST /integrations/oauth/callback`
  consumes the state once, exchanges the code and vault-stores access/refresh
  tokens with expiry and scope. `POST :key/oauth/refresh` refreshes before
  use; expired tokens are never sent. Provider failures are classified
  (`invalid_grant`, `invalid_client`, `unreachable`) without echoing secrets.
- **Generic connection test.** `POST :key/test` probes the configured https
  base URL + test path with the stored credential (after the same
  public-address check the outbound webhooks use) and records
  `ok | auth_failed | expired | unreachable | provider_error | not_configured`
  with latency and detail — wrong secret and expired token are distinct,
  clean results, never a crash and never the secret in the answer.
- **Permissions / RLS / audit / triggers.** Database doors enforce
  `admin.settings` (view to read, edit to write/test/rotate/connect), tables
  are closed by grants and forced RLS and guarded against direct writes,
  every door audits (no secret material), and a trigger writes
  `intfw_events` rows for enable/disable, secret rotation, OAuth connect and
  test outcomes so connectors and the committee bridge subscribe to one
  stream.
- **Acceptance.** `test/integration-framework.test.ts`: vault round-trip,
  rotation, wrong-connection/unknown-key/tamper negatives; PKCE/state,
  code exchange, refresh, invalid-grant/invalid-client/unreachable
  negatives; connection-test ok/wrong-secret/expired/unreachable/
  not-configured; database doors (off-by-default, secret required to enable,
  secret never returned, viewer 403, test event, rotation audit, OAuth
  start + wrong/expired state refused). Operational acceptance with a real
  provider account remains the customer's activation step.
