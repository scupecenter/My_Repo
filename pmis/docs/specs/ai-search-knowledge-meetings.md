# Ask search, knowledge, citation, glossary, meetings and messages (13 items)

Items: AI-02.01 AI-02.02 AI-02.03 AI-02.04 AI-02.05 AI-02.06 AI-02.07 AI-02.08 PLATREV-09 PLATREV-14 PLATREV-17 AI-07.02 AI-07.03.

- Surface in its place: route `ai/search-knowledge`, linked from the Ask panel
  header; API under `ai/design48/search14` (surface/settings/records/run/tick).
- One typed operation per item with typed fields (no generic JSON page):
  natural Ask with clarifying questions instead of guessing, citation check
  blocking any uncited number (value/unit, metric+version, source, filters,
  as-of, record count, formula, query id, drill-down), displayed query plan
  with approval gate for heavy/sensitive queries, hybrid lexical+semantic
  search with permission trim before ranking, versioned knowledge ingest with
  review/expiry policy, unknown declaration, fact/interpretation/assumption
  split, structured follow-up context with shown diff, admin-editable Arabic
  telecom glossary (synonyms, abbreviations CW/TE/HOTO/On-Air, disambiguation,
  import/export via settings), consent-gated meeting transcription with
  speakers/timestamps/summary/decisions/search/retention/redaction,
  meeting-to-action proposals for human confirm via existing task/decision
  paths, message drafts with human approval before any external send, and
  thread summaries citing message/date per claim with injection flagged.
- Stored hierarchical settings `ai48.search14`
  (global/tenant/project/role/user, preview/save/rollback/export/audit),
  scoped records with links/events, notification outbox with DLQ, background
  trigger tick. Real permission grid (ai/meetings/mail.self module.action),
  server-derived scope; request-body scope/permissions are rejected.
- Migration 12072 (idempotent ai48 core, RLS forced, doors only) with
  byte-identical mirror `db/sql/12072_ai48_search14_persisted.sql`.
- Acceptance/integration/RLS tests pushed. Checking/merging and operational
  acceptance remain separate; no send/sign/pay/source-edit without approval.
