# Field masking for AI and feeds

Status: **implemented on the AI side** (this PR); the setting, its SQL doors and the feed side are migration 1843 (#1803). Design: one shared list with an ai/feed/both flag per field, kept in Settings, masked means omitted (no placeholder). Two points are OPEN OWNER QUESTIONS (end of this file); the code currently does what is described under them, and this file records the design without standing in for an answer.

## The problem
Row security decides which rows a person, the AI prompt builder or the BI feed may read. It says nothing about which fields of those rows may leave the workspace in a prompt or a dataset. A masked field must not leave even when the row may.

## The rule
- Setting `privacy.masked_fields`: entries `{field, scope: ai|feed|both, note_en, note_ar}`. The code currently seeds national_id, phone, email, address, salary and iban masked (scope both): see open question 2.
- Readers: `masked_fields_cfg()` and `masked_fields_for(scope)` (migration 1843). The AI side calls `masked_fields_for('ai')` once per feature call and omits every listed field code from the prompt it builds. A masked field leaves as nothing, never as a placeholder or scrambled value.
- Masking governs only what the prompt builder and the feed emit; it never changes what a person sees in the app (the sources shown under an answer are unchanged).
- Managed through `admin_set_masked_fields` (System Admin, reason, If-Match, audited). The code adds no new permission key: see open question 1.
- The redact list of `ai.config` stays for one-off literal texts.

## What this PR applies
`ai-features.service.ts`: draft_text, summarize and data_quality build their prompt lines through the mask (site code, name, name_ar, region, status, milestones, updated_at are addressable codes). nl_search sends only the question and the region list; doc_reading sends the user's own upload. Tested in `ai-features.test.ts`.

## Open owner questions (the code stays as described until they are answered)
1. Does masking need its own permission key to manage, or is the existing System Admin settings door enough? Recommended: the existing door (as built).
2. Should the sensitive default fields be seeded masked ON at install, or should the list start empty until an admin chooses? Every other AI default is off; seeding ON is the one exception. Recommended: seeded ON (as built), because a missed field leaks and an extra mask only omits a column.
