# AI Ask settings

Migration 9937: `ai.config` gains the complete `ask` settings object, edited in Settings > AI.
The ask feature itself stays off by default; every default below is today's behaviour.

- `max_records` — records one ask may read (0 = the `ai.reader` cap).
- `max_question_chars` / `max_answer_chars` — question and answer length limits.
- `require_citations` — the prompt requires citing every record used; sources are always returned.
- `answer_language` — auto, Arabic or English.
- `allow_unanchored` — whether a question may search across records, or must anchor on a record.
- `scope_kinds` — the record kinds in scope (empty = all kinds).
- `per_user_daily` — the Ask-only daily cap per user (0 = the shared per-user cap), enforced in
  `ai_call_begin` beside the shared caps.
- `temperature` and `system_prompt_extra` — the generation temperature setting and an extra system
  instruction the admin owns.

The database validates the whole object in `admin_set_ai_config`; a stored configuration without an
ask object reads the defaults. The ask service enforces the lengths, anchoring, scope and record
cap on every call, so a settings change takes effect without a deploy.
