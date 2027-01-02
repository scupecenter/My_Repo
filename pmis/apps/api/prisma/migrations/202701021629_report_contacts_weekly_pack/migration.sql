-- 202701021629_report_contacts_weekly_pack (m166 extras rebuilt on the 1871 design, contract 0.15.4122): the executive weekly pack joins the reports that can
-- be sent to a company contact. Needs 4121 (the catalogue and the send door). Mirror: db/sql/202701021629_report_contacts_weekly_pack.sql (kept identical to
-- prisma/migrations/202701021629_report_contacts_weekly_pack/migration.sql).
--   Only the catalogue changes: report_contact_catalogue() lists weekly_pack next to company_score. The setting reports.company_contacts keeps its
--   current list, so the pack is NOT allowed anywhere until a System Admin adds it in Settings (guarded, step-up, audited). The pack is project-wide,
--   not specific to the company; it is off by default.
-- No table, no role, row-level rule or grant changes.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION report_contact_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$ SELECT '["company_score", "weekly_pack"]'::jsonb $$;

ALTER FUNCTION report_contact_catalogue() OWNER TO sham_definer;
REVOKE ALL ON FUNCTION report_contact_catalogue() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION report_contact_catalogue() TO sham_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN GRANT EXECUTE ON FUNCTION report_contact_catalogue() TO sham_app; END IF;
END $$;
