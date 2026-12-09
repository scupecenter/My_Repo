# AI record reader (BUILD-AI-01 lane B, contract 0.15.9586)

Status: built in this PR. One read path from the AI features to the workspace records, off unless the mode is not off and the caller holds the `ai` view right.

## What it is
`GET /ai/records/{kind}/{id}` reads one record of one of the five kinds an AI feature may quote: a register record, a task, a document, a company or a warehouse item. The answer is `{ kind, id, display, fields: [{ code, value }] }` - a short display label and the fields as addressable codes, ready to become prompt lines (the citations spec, `docs/spec/ai-answer-citations.md`, names the same record as a source).

## Rules
- **Row security is the only gate.** Every read runs in the request transaction as the caller. No definer function and no bypass reads the row. A record the caller may not see answers 404 `not_found`, the same shape and detail as an id that does not exist, so the answer never reveals whether a hidden record exists.
- **Masked fields never leave.** Field codes listed in `privacy.masked_fields` (scope ai or both, migration 1843) are omitted from the answer - masked means omitted, never a placeholder. This applies to fixed columns and to keys of the record's data or custom JSON alike.
- **The AI door applies.** The endpoint needs the `ai` view right and a mode that is not off (the kill switch closes every AI surface). It is a read only: it writes nothing and starts no model call, so no `ai_calls` row; the audit row comes with the feature call that uses the reader.
- **One path, five kinds.** The multi-record path (lane C) and the free-form ask (lane D) build on this reader; no feature reads a record its own way.

## Field codes per kind
- register-record: register_key, record_type, state, version_no, site_code, region, source, updated_at, plus one field per key of the record `data`.
- task: name, state, site_code, region, external_party, planned_date, actual_date, approved_date, due_date, plus `values.*`.
- document: original_name, doc_type, doc_type_code, status, version, mime_type, size_bytes, uploaded_at, approved_date, valid_to, site_code (the current, not withdrawn file of the slot).
- company: name, type, company_type, contract_ref, contract_start, contract_end, is_active, plus `custom.*`.
- warehouse-item: item_code, item_group, name, unit, serialised, expiry_date, plus `custom.*`.

## Library documents (AI-INT-F, contract 0.15.9591)
The `document` kind also answers the text already extracted from the file (`document_texts`, the same text global search reads, OCR included when that switch is on). Nothing is extracted by the reader: the background pass owns extraction.
- Fields added: `text_status` (`done`, `ocr`, `pending` when no row exists yet, `empty`, `unsupported`, `too_large`, `failed`); when status is done or ocr also `text_chars`, `text_truncated` and `text` (the first 20000 characters).
- Same gates as the rest of the reader: caller row security on the file, slot and text rows (no definer bypass), and `privacy.masked_fields` (a masked `text` or `text_status` is omitted). The content is more sensitive than the file name, so it also needs the documents view right (`sites.documents`) in the file's region, and only site documents (no register slot) carry text, the same reach as global search. A caller without that right still gets the file fields, with no text fields.
- No new path, table, grant or permission key.

## Tests
`apps/api/test/ai-reader.test.ts` (including the library text case: pending, done, truncation at 20000, masked `text`, a document outside the regions): allow and deny per kind (a row outside the caller's regions answers 404, the same shape as a missing id), the ai-right and mode-off refusals, and masked-field omission and restore.
