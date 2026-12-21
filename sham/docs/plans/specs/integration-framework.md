# Generic Connect framework — secret vault, OAuth, connection test (migration 9991)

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
  envelopes under the active key without re-entry. The card's **Clear secret**
  button (`POST :key/clear-secret`) drops the secret and OAuth tokens and
  stops the connection in one audited write, and its **Stop** button
  (`POST :key/disable`) disables it at once while keeping the secret, and its
  **Delete connection** button (`POST :key/delete`, audited
  `intfw_connection_delete` door, confirmed in the screen first) removes the
  row with its config, secret and OAuth tokens and disables inbound sources
  linked to it in the same write, so their webhook/API keys stop accepting
  pushes; adopted main connectors are disabled with config and secret wiped
  in their own store first, so nothing revives them (a later test/stop or a
  second delete is a plain 404), a stopped
  OAuth connection cannot refresh, and both actions write `intfw_events`
  (`secret_cleared`, `connection_disabled`). Legacy `v1:` ext secrets
  stay readable for adoption. No read returns a secret or token.
- **Generic OAuth 2.0 + PKCE.** `POST :key/oauth/start` returns the provider
  authorize URL (state single-use, hashed at rest, 10-minute expiry; code
  verifier vault-encrypted). Public `POST /integrations/oauth/callback`
  consumes the state once, exchanges the code and vault-stores access/refresh
  tokens with expiry and scope. The provider's browser redirect lands on
  `GET /integrations/oauth/callback?code&state`, which does the same exchange
  and answers 303 to the fixed in-app integrations settings page
  (`?oauth=connected|failed`) — the destination is never taken from the query
  and carries no code, state or secret. `POST :key/oauth/refresh` refreshes before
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

## Adoption (no parallel engines)

Existing main connectors run on this framework, not beside it:
`external-integrations.service.ts` stores every kind secret (scim, esign,
erp, jira, release, teams) as a vault envelope and decrypts through the
vault (legacy v1 still readable, so rotation adopts in place). The framework
test/rotate endpoints accept those kinds directly and operate on the
connector's own stored secret — the admin enters each secret once, in the
connector's own card. Adoption is the atomic `intfw_ext_adopt` door: it locks
the ext row, preserves the whole config of all six kinds (allowlisted, never
secret material) and creates the framework mirror only when absent
(`ON CONFLICT DO NOTHING`), so concurrent adoption never overwrites a mirror
or an admin's framework save; stop/clear create the stopped mirror the same
way when none exists yet. New connectors (Slack, Zoom, SharePoint/OneDrive,
calendar, SSO) consume `secret-vault.ts`, `oauth.ts` and
`connection-test.ts` instead of building their own secret/OAuth/test code;
their provider-specific code is only the API calls. Merge order with sibling
batches: framework first, then connectors restack on it (shared files:
`app.module.ts`, `ExternalIntegrations.tsx`, `external-integrations.service.ts`
— own-line edits only). The settings card text is complete in English and
Arabic inside the component (29 keys each, parity checked), so no i18n file
is touched by this batch.
