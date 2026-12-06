-- 7503_tpl_workflow_publish_sync (contract 0.15.7503): publishing a workflow version regenerates the stream/master Excel templates.
-- Mirror: db/sql/7503_tpl_workflow_publish_sync.sql (kept identical).
--
-- Why: the system generates the Excel templates from its own state (tpl_columns / tpl_stream_columns / tpl_master_columns read the
-- PUBLISHED workflow via tpl_active_workflow()), and tpl_fields_changed() -> tpl_sync_all() is wired as a trigger on every table the
-- generators read -- except workflow_definitions. admin_wf_publish() (089) only flips status to 'published'; nothing re-synced the
-- templates, so after a publish the stream/master downloads kept the OLD workflow's tasks/sequence until an unrelated change fired a
-- sync. These triggers close that gap: every publish re-syncs the templates in the same transaction, so the download always carries the
-- latest workflow.
-- Gap 3 (by design, no build): dropdown options for Setting-list / custom-list values are deliberately NOT in the field hash (036 header
-- comment: "the database checks every value again on upload"), so a list change issues no new version; the upload re-validates every
-- value against the current system state, so correctness is preserved and only the suggestions can lag.

-- 1. A workflow publish regenerates the templates (gap 1): the UPDATE trigger fires when a version becomes published (the
-- admin_wf_publish path and any direct SQL publish); the INSERT trigger covers a directly-inserted published version. tpl_sync_all()
-- only issues new versions when a hash changed, so a publish with no template effect is a no-op.
DROP TRIGGER IF EXISTS tpl_workflow_definitions_changed ON workflow_definitions;
CREATE TRIGGER tpl_workflow_definitions_changed AFTER UPDATE OF status ON workflow_definitions
  FOR EACH ROW WHEN (NEW.status = 'published') EXECUTE FUNCTION tpl_fields_changed();
DROP TRIGGER IF EXISTS tpl_workflow_definitions_inserted ON workflow_definitions;
CREATE TRIGGER tpl_workflow_definitions_inserted AFTER INSERT ON workflow_definitions
  FOR EACH ROW WHEN (NEW.status = 'published') EXECUTE FUNCTION tpl_fields_changed();

-- 2. permit_types feeds register-field options (gap 2, completeness): a permit-type change regenerates the templates. In practice
-- permit_types is seed-only (RLS rls_seed_write; pmis_app revoked INSERT/UPDATE/DELETE) and changes arrive via migrations, which call
-- SELECT tpl_sync_all(); the trigger covers any direct change.
DROP TRIGGER IF EXISTS tpl_permit_types_changed ON permit_types;
CREATE TRIGGER tpl_permit_types_changed AFTER INSERT OR UPDATE OR DELETE ON permit_types
  FOR EACH STATEMENT EXECUTE FUNCTION tpl_fields_changed();

-- Settle any drift from past publishes (a publish before this migration left the old workflow's templates in place).
SELECT tpl_sync_all();
