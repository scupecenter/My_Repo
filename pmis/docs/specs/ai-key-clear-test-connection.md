# AI: clear a provider key, test a connection (migrations 3811 and 3812, contract 0.15.3812)

Status: built in this PR. Additive: no new table, no new permission key, no role change, no new grant on a table.

## Why

A provider key in Settings > AI could be replaced but never removed, and there was no way to check a provider before switching AI on.

## What

- **Clear key** (`POST /settings/ai/key/clear`, admin of `ai`, reason, step-up, audited `ai_key_clear` without a value): `ai_provider.key_enc` may now be NULL (an existing column change, no DELETE grant needed); the row stays and `has_key` turns false. `ai_key_enc` already returns NULL for a cleared key, so a call goes on without a bearer token, as for a local provider that never had one.
- **Test connection** (`POST /settings/ai/test`, admin of `ai`): the API sends one fixed message with no company data to the provider as saved. It works while AI is off, honours the endpoint rules and the external provider lock, and returns `ok`, `model`, `ms` and a short `error` code. The SQL door `admin_ai_test_audit` only records that the test ran and its outcome (audit `ai_connection_test`); it writes no `ai_calls` row.
- **Address-checked connect**: the model call resolves the endpoint host at connection time, applies the same address rule to every answer and connects to an address it has just checked, so the check and the connection cannot disagree (DNS rebinding). A redirect is never followed.

## Web

Settings > AI gains a Test connection button per provider and a Clear key button (reason, step-up). EN + AR strings.

## Data

`ai_provider.key_enc` drops NOT NULL. Functions: `ai_state()` re-created (has_key per provider), `admin_ai_test_audit(text,boolean,text,integer)` owner pmis_definer, EXECUTE to pmis_definer and pmis_app. No permission key, no role.

## Tests

API: `test/ai-foundation.test.ts`, `test/bi-feed-gate.test.ts`. Web: `AiSettings.test.tsx`. SQL and the API suite run first in CI (not run locally).
