# Field masking for AI and feeds

Status: **implemented on the AI side** (this PR); the setting, its SQL doors and the feed side are migration 1843 (#1803). Decisions of 2026-12-02 relayed from the owner through the coordinating agent: one shared list with an ai/feed/both flag per field, kept in Settings, managed by a System Admin with no new permission key, sensitive fields seeded masked ON, masked means omitted (no placeholder).

## The problem
Row security decides which rows a person, the AI prompt builder or the BI feed may read. It says nothing about which fields of those rows may leave the workspace in a prompt or a dataset. A masked field must not leave even when the row may.

## The rule
- Setting `privacy.masked_fields`: entries `{field, scope: ai|feed|both, note_en, note_ar}`. Seeded masked: national_id, phone, email, address, salary, iban (scope both).
- Readers: `masked_fields_cfg()` and `masked_fields_for(scope)` (migration 1843). The AI side calls `masked_fields_for('ai')` once per feature call and omits every listed field code from the prompt it builds. A masked field leaves as nothing, never as a placeholder or scrambled value.
- Masking governs only what the prompt builder and the feed emit; it never changes what a person sees in the app (the sources shown under an answer are unchanged).
- Managed through `admin_set_masked_fields` (System Admin, reason, If-Match, audited). No new permission key.
- The redact list of `ai.config` stays for one-off literal texts.

## What this PR applies
`ai-features.service.ts`: draft_text, summarize and data_quality build their prompt lines through the mask (site code, name, name_ar, region, status, milestones, updated_at are addressable codes). nl_search sends only the question and the region list; doc_reading sends the user's own upload. Tested in `ai-features.test.ts`.
