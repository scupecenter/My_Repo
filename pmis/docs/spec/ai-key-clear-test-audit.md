# AI: clear a provider key, audited connection test, pinned endpoint (migration 999712, contract 0.15.999712)

Status: built in this PR, extracted onto current main from the stacked carriers that carried these doors; the stacks
themselves are not merged. Additive: no new table, no new permission key, no role change, no new grant on a table.

## Why

A provider key in Settings > AI could be replaced but never removed, the connection test left no audit row, and the
model call checked the endpoint address and then let `fetch` resolve and redirect on its own — so a redirect target
or a rebound DNS answer could receive the key at an address that was never checked.

## What

- **Clear key** (`PUT /settings/ai/key` `{action:"clear"}`, admin of `ai`, reason, step-up, audited `ai_key_clear` without a
  value): the sealed `ai_provider` row is deleted, so `has_key` reads false with no `ai_state()` redefinition and
  `ai_key_enc()` returns NULL. The next call goes without a key and fails closed at the provider, exactly as for a
  provider that never had one. Clearing a provider with no key is a 409.
- **Audited connection test** (`POST /settings/ai/test`, unchanged contract): one fixed ping with no workspace data
  to the provider as saved, before the mode is switched on, under the endpoint rules and the external lock. Every
  outcome — ok, refused (unconfigured/locked), failed — is recorded through `admin_ai_test_audit` as audit
  `ai_connection_test` with a short error code only (never provider text, never the key); no `ai_calls` row is
  written. A failed audit write fails the test closed instead of reporting an unaudited success. Package 25: a
  configured embeddings model is pinged too through the same pinned endpoint and sealed key (chat-only success
  never activates an untested embeddings model), and every outcome carries the forced fingerprint
  (`aiConnectionFingerprint`: SHA-256 of kind, endpoint, chat model, embeddings model — no secret in it).
  `ai_connection_test_state(provider, fingerprint)` returns `ok` only for that exact fingerprint; a legacy test
  row without one, or any other endpoint/model, is `none`.
- **Activation gate** (PLAN14-10): a provider is live when a call may reach it — the configured provider, the
  fallback other provider, and any provider governance routing may order or fall back to (external only while
  unlocked). Becoming live (switching AI on, switching provider, enabling fallback/routing to it, unlocking the
  external provider into a live slot) never rides a failed connection test, and the external provider becomes
  live only on a current successful test of the saved endpoint, model and sealed key (`ai_connection_test_state`):
  a successful test goes stale once the key is replaced or cleared or the AI config is saved after it, a failed
  test stays failed through key and config changes until a fresh test passes, an endpoint/model change riding
  in the activating save itself was never tested, the external endpoint, model or embeddings model cannot
  change while the external provider is live, and its sealed key cannot be replaced while live either
  (a key-only change never passes the config gate) — rotate while it is not live, test, then activate.
  Clearing the key stays immediate even while live: revoking a compromised key never waits.
- **Address-checked connect, no redirect**: chat and embeddings POST over `node:http(s)` instead of `fetch`. The
  connection resolves the host itself once through `resolvePinnedUrl` and connects only to the validated
  addresses through `requestPinnedUrlStream`, applying the same address rule to every answer
  (external: public only; local: loopback/private only — documentation, reserved, multicast and
  link-local addresses are not a local server and are refused) and connects only to an address it has just checked, so
  the check and the connection cannot disagree (DNS rebinding / TOCTOU). TLS still verifies against the original
  host name. A redirect is never followed: a 3xx is refused as an http error, so the key only ever goes to the
  checked endpoint. One stream line is capped (a line that never ends is refused, not buffered).
  The save-time endpoint check runs that same pinned resolution under the kind rule (one bounded
  resolution, every answer judged, trailing-dot forms judged as the connection judges them), so no
  second, divergent DNS rule can drift from the connect rule; a query or fragment in the saved
  endpoint is refused, because the client appends its fixed path to the endpoint text and a smuggled
  `?`/`#` would move that path out of the request target the key was configured for.

## Web

Settings > AI gains a Clear key button per provider that has a key (reason dialog, step-up as on the server), wired
through `useClearAiKey`, the mock handler and the real-API route list. EN + AR strings.

## Data

Migration `999712_ai_key_clear_test_audit` (prisma + `pmis/db/sql` mirror, byte-identical; number reserved in
`pmis/docs/reference/migration-reservations.md`). 999712 sorts after 1661 (`ai_provider`, `ai_state`) and after 9970
(the last `ai_state` definition) in lexicographic order, so every referenced object exists on a fresh database.
Functions `admin_clear_ai_key(text,text)`, `admin_ai_test_audit(text,boolean,text,integer,text)` and
`ai_connection_test_state(text,text)`, owner
`pmis_definer`, EXECUTE to `pmis_definer` and `pmis_app`. No permission key, no role, no schema change.

## Tests

API `test/ai-foundation.test.ts`: clear needs admin/step-up/reason, row deleted, `has_key` false, audit without the
value, second clear 409; connection test audited ok/refused/failed with no `ai_calls` row; `resolvePinnedUrl` refuses
a forbidden address for the external kind, allows loopback/unique-local for local and refuses
reserved/documentation/link-local for local; redirect refused for chat and embeddings
with the target never hit; endless stream line refused. Web `AiSettings.test.tsx`: set key, clear it with a
reason, `has_key` off and the saved-key state gone.

## Package 25 audit repairs (independent review)

- The connection test takes its fingerprint before every gate (a refused test audit row is
  bound to the exact endpoint/models it refused), refuses a registry-blocked/deprecated/
  unapproved chat or embeddings model at the test door exactly as at the call door, prices
  and hard-cost-gates the embeddings ping too, and runs chat + embeddings inside one shared
  20s deadline in the request transaction (two fresh budgets could outlive it).
- Embeddings ride every chat door: capability registry, `semantic_index` switch (OFF by
  default), `ai.view`, capability switch (`can_execute=false`, HITL), model registry,
  platform `local_only`, external lock, hard cost ceilings, pinned endpoint, bounded retry
  with the attempt count stamped in the durable `ai_calls` trace on success and failure.
  A non-finite (`1e999`) or over-dimension vector is refused; one stream line is capped
  whether or not its newline arrives.
- No DLQ/outbox for model calls, by proof not by omission: calls are synchronous inside the
  request transaction, bounded retry (3 attempts, transient only, never after a streamed
  token, never a redirect) runs inside the provider budget, the exhausted failure is durable
  in `ai_calls` (chat and embeddings, with attempts) or the connection-test audit, and
  `keep_text=false` forbids storing the prompt a replay would need. The single automation
  outbox stays the only outbox; no second queue is created.
- Meeting summary: only a transcript/notes artifact is summarized; one stored summary per
  source artifact (repeat calls return the existing row, `force:true` regenerates); the
  transcript rides the prompt as untrusted content between markers it cannot forge. The
  artifacts list returns summary provenance (`artifact_id`, `ai_written`, `ai_call_id`) for
  summary/decisions rows only, so dedupe reads what the door stored.
- Field mapping: `POST /settings/ai/test` answers 200 with `fingerprint` and
  `embeddings_tested` in OpenAPI, the generated schema, the web type and the mock alike.
- Full provider delete (`PUT /settings/ai/key` `{action:"delete_provider"}`, admin + step-up +
  reason, audited `ai_provider_delete` with no value): endpoint, models,
  embeddings model and sealed key are deleted in one door; deleting the active
  provider switches AI off and drops fallback and the external unlock, so a
  stale draft cannot resurrect it. Clearing only the key stays the lighter door.
- Pagination with no hard cap: `GET /settings/ai/calls` and
  `GET /connect/advanced/meetings/{id}/artifacts` take `limit` (1..1000,
  default 200) and `offset` and answer `next_offset` until null; analytics and
  the meeting-summary dedupe page through every row internally. The provider
  preset catalog lives once in `apps/web/src/api/ai.ts`
  (`AI_PROVIDER_PRESETS`); a custom endpoint is typed in the endpoint field.

- Surfaces: OpenAPI (`PUT /settings/ai/key` actions, paginated
  `/settings/ai/calls` and `/connect/advanced/meetings/{id}/artifacts`,
  fingerprinted `/settings/ai/test`) and the generated web schema carry the
  same shapes; the web mock rejects an invalid `limit`/`offset` exactly as
  the API does (no silent clamping), and `offset` is bounded to the SQL
  `integer` range on both paginated doors. Connect Mobile exposes no
  provider-admin or sealed-key door (its AI surface stays draft/proposal
  with human approval, `officialBeforeHumanApproval: false`), the Report
  Center catalogue gains no AI-provider report (provider state is an admin
  setting, not a register read), and `docs/reference/relations-map.md`
  already carries the `ai_calls` audit row and the
  `connect_meeting_artifacts` relations this package pages through — no
  new table, relation or outbox is added, so no relations-map row changes.
