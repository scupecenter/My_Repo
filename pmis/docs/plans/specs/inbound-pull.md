# Inbound pull (REG-PROP-6, contract 0.15.9433, migration 9433)

On the inbound integrations of 4084 (landed). The signed push (receiver + map + draft, off by default) is built there; this adds the
scheduled pull half of the gap: the API asks a configured URL on an interval and feeds the body through the same map-and-draft path.

## Design (agreed with the 4084 shape)
- `inbound_sources` gains (additive, all nullable/defaulted): `pull_url text CHECK (^https?://)`, `pull_interval_min int NOT NULL DEFAULT 60 (5..10080)`,
  `pull_token_enc bytea` (AES-256-GCM like a signing secret, row id as AAD, never returned after saving), `pull_last_at timestamptz`.
  Off by default: pull_url NULL means no pull. Enabling the pull still needs the source enabled (its key+map rules stay).
- Doors: `admin_save_inbound_pull(p_id, p_url, p_interval, p_token_enc, p_reason)` (admin.settings + reason + audit, rev bump; empty bytea clears the token,
  NULL keeps it), `inbound_pull_due(p_limit)` (enabled, not archived, pull_url set, last+interval<=now(), NULLS FIRST, cap 20),
  `inbound_pull_mark(p_source)` (sets pull_last_at). Grants by the 4084 pattern (pmis_definer execute; admin door to pmis_app). rls-allowlist note if a new table is added - none here.
- Service: second 60s interval next to retryDue (same busy-flag pattern, jobsEnabled gate): for each due source, decrypt token (if any),
  GET the URL (10s timeout, `authorization: Bearer <token>` when set, NO redirects followed, response body capped at the signed-push
  limit of 100kb while it streams in), pass the JSON body through `inbound_receive`
  (key 'pull', ip 'pull', nonce = body sha) - the same map, type checks, daily cap, dry run and request log as a signed push; a fetch or JSON
  failure is logged as a rejected request with reason `pull_failed`; `inbound_pull_mark` runs on every attempt (the interval is the throttle).
- SSRF: block link-local/loopback/private ranges after DNS resolution, like the outbound destination pattern (reuse its guard).
  The check runs at save time AND again at pull time: the pull resolves once and connects only to the pinned validated addresses
  (`resolveWebhookUrl` + `requestPinnedHttpsBody` in outbound.service), so a DNS answer that changes after saving (rebinding) can
  never steer the pull, bearer token included, to a private address. A test refuses private literals at pull time.
- Controller: `PUT /settings/integrations/inbound/{id}/pull` -> savePull; overview json gains pull_url/interval/last_at/has_token (patch inbound_overview_json in place, idempotent).
- Test `apps/api/test/inbound-pull.test.ts`: pull off by default (no row due), save door validation + audit + token not readable back, due selection before/after mark, interval respected, dry-run pull opens no draft.
- Docs: HANDOVER bullet, openapi history 0.15.9433 + pull fields on the source schema + the pull door path, AR fragment. Mirror cmp-verified.

## Not covered
- Nothing: the settings screen fields for the pull config (URL, interval, token set/clear) are on the inbound settings screen.
