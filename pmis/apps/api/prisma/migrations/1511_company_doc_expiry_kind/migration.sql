-- 1511_company_doc_expiry_kind: the company document expiry kind for the generic alert rules.
-- Mirror: db/sql/1511_company_doc_expiry_kind.sql (kept identical to prisma/migrations/1511_company_doc_expiry_kind/migration.sql).
--
-- The kind `company_doc_expiry` is provided once, by 8035 (params type_code and days) and 8855
-- (the optional repeat_weekly param). This carrier first drafted the same kind with no params;
-- keeping that draft would shadow the 8035 branch (its in-place patch skips a kind that is
-- already present) and break the 8855 anchor, so this migration deliberately changes nothing:
-- one kind, one registry record, the fuller 8035/8855 semantics. No table, no grant, no reset
-- change. The carrier keeps the proof tests and the documentation of the single kind.
SELECT 1;
