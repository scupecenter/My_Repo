-- 1115 (contract 0.15.1115, m166 part 3): the executive weekly pack joins the reports that can be sent to a company contact.
--   Only the catalogue changes: report_contact_catalogue() lists weekly_pack next to company_score. The setting reports.company_contacts keeps its current list, so the pack is NOT
--   allowed anywhere until a System Admin adds it in Settings (guarded, audited). The pack is project-wide, not specific to the company: the owner chose to allow it, off by default.
-- No table, no role, row-level rule or grant changes.
CREATE OR REPLACE FUNCTION report_contact_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$ SELECT '["company_score", "weekly_pack"]'::jsonb $$;
