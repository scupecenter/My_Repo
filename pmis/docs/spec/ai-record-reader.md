# AI record reader (BUILD-AI-01 lanes B-D, contracts 0.15.9586-0.15.9588)

Status: built in this PR. One read path from the AI features to the workspace records, off unless the mode is not off, the caller holds the `ai` view right and the kind's `ai_read.<scope>` scope (9592).

## What it is
`GET /ai/records/{kind}/{id}` reads one record of one of the five kinds an AI feature may quote: a register record, a task, a document, a company or a warehouse item. The answer is `{ kind, id, display, fields: [{ code, value }] }` - a short display label and the fields as addressable codes, ready to become prompt lines (the citations spec, `docs/spec/ai-answer-citations.md`, names the same record as a source).

## Rules
- **The read scope gates the kind.** Before any row is read, `ai_can_read(scope)` (migration 9592) must hold for the kind's scope: register-record needs `registers`, task `tasks`, document `documents`, company `companies`, warehouse-item `warehouse`. A missing scope is 403 `action_forbidden`, the same refusal as a missing `ai` right, and reveals nothing about the record. Granting the whole `ai_read` module opens every kind; no role holds any scope by default.
- **Row security decides the row.** Every read runs in the request transaction as the caller. No definer function and no bypass reads the row. A record the caller may not see answers 404 `not_found`, the same shape and detail as an id that does not exist, so the answer never reveals whether a hidden record exists.
- **Masked fields never leave.** Field codes listed in `privacy.masked_fields` (scope ai or both, migration 1843) are omitted from the answer - masked means omitted, never a placeholder. This applies to fixed columns and to keys of the record's data or custom JSON alike.
- **The AI door applies.** The endpoint needs the `ai` view right, the kind's read scope and a mode that is not off (the kill switch closes every AI surface). It is a read only: it writes nothing and starts no model call, so no `ai_calls` row; the audit row comes with the feature call that uses the reader.
- **One path, five kinds.** The multi-record path (lane C) and the free-form ask (lane D) build on this reader; no feature reads a record its own way.

## Field codes per kind
- register-record: register_key, record_type, state, version_no, site_code, region, source, updated_at, plus one field per key of the record `data`.
- task: name, state, site_code, region, external_party, planned_date, actual_date, approved_date, due_date, plus `values.*`.
- document: original_name, doc_type, doc_type_code, status, version, mime_type, size_bytes, uploaded_at, approved_date, valid_to, site_code (the current, not withdrawn file of the slot).
- company: name, type, company_type, contract_ref, contract_start, contract_end, is_active, plus `custom.*`.
- warehouse-item: item_code, item_group, name, unit, serialised, expiry_date, plus `custom.*`.

## Tests
`apps/api/test/ai-reader.test.ts`: allow and deny per kind (a row outside the caller's regions answers 404, the same shape as a missing id), the ai-right, per-kind scope (no scope 403 on every kind; a companies-only scope opens only companies), group-membership-grants-nothing and mode-off refusals, and masked-field omission and restore.

## The multi-record path (lane C, contract 0.15.9587)
Three endpoints over the same reader - the same gate (ai right, the kind's ai_read scope 9592, mode not off), the same masking, the same non-revelation:

- `POST /ai/records/list` `{ kind, q?, cursor?, limit? }` lists the ids and display labels of one kind as the caller, page by page. `q` is a text filter on the display columns. The page is at most the record cap in force; the answer is `{ kind, items, total, next_cursor, max_records }` and `next_cursor` (an offset) is null at the end. The total only ever covers records the caller may see.
- `POST /ai/records/open` `{ items: [{ kind, id }] }` reads several records at once, at most the cap. More ids than the cap is 422 naming the cap. A hidden or missing id is silently omitted from the answer, so a batch never reveals whether a hidden record exists.
- `POST /ai/records/aggregate` `{ kind, q? }` counts the records of one kind the caller may see, optionally narrowed by the same text filter: `{ kind, total, max_records }`.

### The record cap
The most records one call may touch is `ai.reader.max_records` (migration 9587, seeded 20, a guarded settings key). No default cap exists anywhere in code: the endpoints read the cap on every call through `ai_reader_max_records()`, so a change takes effect on the next call without a deploy. A System Admin changes it through `admin_set_ai_reader(max_records, reason, If-Match version)` - audited `ai_reader_update`, same door shape as the masking list (1843). `ai_reader_state()` is the read side for the admin screen.

## The free-form ask (lane D, contract 0.15.9588, migration 9588)
`POST /ai/ask` asks one free-form question (`{ question, records? }`) over the reader. With anchor records - the "Ask about this record" button on every record page (register record, task, document, company, warehouse item) sends them - the answer is about exactly those; without anchors the question's significant words (4+ letters, at most 5) are the text filter across the five kinds, a per-kind share of the cap. Every record is read through this reader: caller row security, masked fields omitted, hidden records silently dropped. At most the record cap (`ai.reader.max_records`) enters one ask; more anchors than the cap is 422 naming the cap.

The answer cites the records it read (`sources`, the citations spec); an answer built on no records says so plainly. Every call is an `ai_calls` row like any feature call, behind the `ask` feature switch in `ai.config` (default off; a System Admin switches it on like any feature). Migration 9588 only widens the feature lists of 1661 (the ai_cfg default, admin_set_ai_config, ai_call_begin and the ai_calls feature check) to include `ask`.
