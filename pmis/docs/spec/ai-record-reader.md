# AI record reader (BUILD-AI-01 lanes B-D, contracts 0.15.9586-0.15.9588)

Status: built in this PR. One read path from the AI features to the workspace records, off unless the mode is not off, the caller holds the `ai` view right and the kind's `ai_read.<scope>` scope (9592).

## What it is
`GET /ai/records/{kind}/{id}` reads one record of one of the kinds an AI feature may quote: a register record, a task, a document, a company, a warehouse item, or an O&M record (item 38: handover batch, custody transfer, O&M ticket, NOC event, asset). The answer is `{ kind, id, display, fields: [{ code, value }] }` - a short display label and the fields as addressable codes, ready to become prompt lines (the citations spec, `docs/spec/ai-answer-citations.md`, names the same record as a source).

## Rules
- **The read scope gates the kind.** Before any row is read, `ai_can_read(scope)` (migration 9592) must hold for the kind's scope: register-record needs `registers`, task `tasks`, document `documents`, company `companies`, warehouse-item `warehouse`, and every O&M kind `om` (999697). A missing scope is 403 `action_forbidden`, the same refusal as a missing `ai` right, and reveals nothing about the record. Granting the whole `ai_read` module opens every kind; no role holds any scope by default.
- **Row security decides the row.** Every read runs in the request transaction as the caller. No definer function and no bypass reads the row. A record the caller may not see answers 404 `not_found`, the same shape and detail as an id that does not exist, so the answer never reveals whether a hidden record exists.
- **Masked fields never leave.** Field codes listed in `privacy.masked_fields` (scope ai or both, migration 1843) are omitted from the answer - masked means omitted, never a placeholder. This applies to fixed columns and to keys of the record's data or custom JSON alike.
- **The AI door applies.** The endpoint needs the `ai` view right and a mode that is not off (the kill switch closes every AI surface). It is a read only: it writes nothing and starts no model call, so no `ai_calls` row; the audit row comes with the feature call that uses the reader.
- **One path, every kind.** The multi-record path (lane C, below) and the free-form ask (lane D) build on this reader; no feature reads a record its own way.

## Field codes per kind
- register-record: register_key, record_type, state, version_no, site_code, region, source, updated_at, plus one field per key of the record `data`.
- task: name, state, site_code, region, external_party, planned_date, actual_date, approved_date, due_date, plus `values.*`.
- document: original_name, doc_type, doc_type_code, status, version, mime_type, size_bytes, uploaded_at, approved_date, valid_to, site_code (the current, not withdrawn file of the slot).
- company: name, type, company_type, contract_ref, contract_start, contract_end, is_active, plus `custom.*`.
- warehouse-item: item_code, item_group, name, unit, serialised, expiry_date, plus `custom.*`.
- om-handover-batch / om-custody-transfer / om-ticket / om-noc-event / om-asset (item 38, 999697): allowlisted scalar fields only, read through the one database door under the `ai_read.om` scope, the caller's unit view right (`sites`, or `corrective_work_orders` for ticket/NOC), and region/project/custody visibility re-checked in the database. A hidden row is absent in read, list and count; a kind whose O&M table has not landed yet answers absent/empty. Party and actor ids never leave the door.

## Tests
`apps/api/test/ai-reader.test.ts`: allow and deny per kind (a row outside the caller's regions answers 404, the same shape as a missing id), the ai-right and mode-off refusals, and masked-field omission and restore.

## The multi-record path (lane C, contract 0.15.9587)
Three endpoints over the same reader - the same gate (ai right, the kind's ai_read scope 9592, mode not off), the same masking, the same non-revelation:

- `POST /ai/records/list` `{ kind, q?, cursor?, limit? }` lists the ids and display labels of one kind as the caller, page by page. `q` is a text filter on the display columns. The page is at most the record cap in force; the answer is `{ kind, items, total, next_cursor, max_records }` and `next_cursor` (an offset) is null at the end. The total only ever covers records the caller may see.
- `POST /ai/records/open` `{ items: [{ kind, id }] }` reads several records at once, at most the cap. More ids than the cap is 422 naming the cap. A hidden or missing id is silently omitted from the answer, so a batch never reveals whether a hidden record exists.
- `POST /ai/records/aggregate` `{ kind, q? }` counts the records of one kind the caller may see, optionally narrowed by the same text filter: `{ kind, total, max_records }`.

### The record cap
The most records one call may touch is `ai.reader.max_records` (migration 9587, seeded 20, a guarded settings key). No default cap exists anywhere in code: the endpoints read the cap on every call through `ai_reader_max_records()`, so a change takes effect on the next call without a deploy. A System Admin changes it through `admin_set_ai_reader(max_records, reason, If-Match version)` - audited `ai_reader_update`, same door shape as the masking list (1843). `ai_reader_state()` is the read side for the admin screen.

## The free-form ask (lane D, contract 0.15.9588, migration 9588; unified 0.15.9940)
The free-form question runs through the one Ask panel and `POST /ask` (anchored records, visible
context, history, Connect threads) — there is no parallel answer door. The "Ask about this
record" button on every record page (register record, task, document, company, warehouse item)
opens that panel with the record as its context. Every record is read as the caller through the
reader path: caller row security, masked fields omitted, hidden records silently dropped, at
most the record cap (`ai.reader.max_records`) per call.

Citations name only records actually read (the citations spec); an answer built on no records
says so plainly. Every model call is an `ai_calls` row like any feature call, behind the `ask`
feature switch in `ai.config` (default off; a System Admin switches it on like any feature).
Migration 9588 only widens the feature lists of 1661 (the ai_cfg default, admin_set_ai_config,
ai_call_begin and the ai_calls feature check) to include `ask`.


## AI platform layer (AI-01, AI-02, AI-12, SYS, SEC)

One deterministic core (`apps/api/src/ai/ai-platform.ts`) under Ask and the AI features; Ask is a
surface over it, never a second engine. Settings live once in `ai.reader.platform` (migration 9587),
every switch off by default, saved through `PUT /settings/ai/platform` (admin, reason, If-Match,
audit `ai_platform_update`), read through `GET /settings/ai/platform` and dry-run through
`POST /settings/ai/platform/simulate`.

- Hierarchy global -> tenant -> project -> role -> user with provenance, preview and rollback snapshot.
- Multi-level emergency stop: global, tenant, project, capability, tool, automation, user, role, provider.
- Data classification (public/internal/sensitive/restricted), secret block, PII redaction,
  no training on customer data by default, residency with no silent fallback region.
- Every deterministic number carries a citation (value, metric + version, definition, source,
  filters, as-of, record count, formula, query id, drill-down) and a visible query plan;
  list/open/aggregate return both. Uncited numbers in a narrative are detected for blocking.
- Semantic metric catalogue and tool registry with strict contracts; the orchestrator validates a
  proposed plan (steps, approvals, idempotency, tool origin) before anything runs.
- Evaluation drift (pass/citation/latency/cost) with alert or rollback, and incident response
  (restricted leak, wrong number, unauthorized change, injection, cost runaway, provider outage).
- SEC controls: prompt-injection guard, output sanitization, file-scan quarantine, cache
  invalidation on settings/permission change, deletion propagation to derived stores, consumption
  limits, supply-chain inventory, and the OWASP LLM01-10 control map in the status answer.

## Ask memory sessions (contract 0.15.9734, migration 9734)
`POST /ai/ask` is the memory carrier door next to the one Ask panel: with `session_id` it continues
the caller's own session (owner-only; another owner's session is 404 and existence is never leaked),
prepending the last turns within the configured budget after `redact[]`. Sessions expire 24 hours
after the last turn (daily `ai_ask_memory` sweep; data reset wipes them), at most 20 live per caller
and 50 turns each, behind the `ask` and `ask_memory` switches (both default off; `ask_memory`
without `ask` is refused at the config door). Every turn is one `ai_calls` row, feature `ask`.
