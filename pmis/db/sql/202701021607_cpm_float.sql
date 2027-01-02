-- 202701021607_cpm_float: dependency type and lag on the site stage links (2740), the extras of the CPM float work (GAP2-03 on main).
--   site_stage_links gains dep_type (FS / SS / FF / SF, default FS) and lag_days (default 0, negative is a
--   lead) so a drawn link carries the dependency the CPM engine (apps/web/src/lib/cpm.ts) computes with.
--   Existing links keep FS/0, which is exactly how they were drawn before. site_stage_links_list() returns both
--   fields. The CPM settings are not added here: main already holds them in ui.features (cpm section).
-- Mirror: apps/api/prisma/migrations/202701021607_cpm_float/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.site_stage_links ADD COLUMN IF NOT EXISTS dep_type text NOT NULL DEFAULT 'FS'
  CHECK (dep_type IN ('FS', 'SS', 'FF', 'SF'));
ALTER TABLE public.site_stage_links ADD COLUMN IF NOT EXISTS lag_days integer NOT NULL DEFAULT 0
  CHECK (lag_days BETWEEN -365 AND 365);
COMMENT ON COLUMN public.site_stage_links.dep_type IS '9484: dependency type for CPM (FS finish-start, SS start-start, FF finish-finish, SF start-finish).';
COMMENT ON COLUMN public.site_stage_links.lag_days IS '9484: dependency lag in days for CPM; negative is a lead.';

DO $$
DECLARE def text; anchor text := '''from_code'', l.from_code, ''to_code'', l.to_code, ''created_at'', l.created_at';
BEGIN
  def := pg_get_functiondef('public.site_stage_links_list(uuid)'::regprocedure);
  IF position('dep_type' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'site_stage_links_list(): the link json anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', ''dep_type'', l.dep_type, ''lag_days'', l.lag_days');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('cpm_link_types_applied', 'workflow', NULL,
        jsonb_build_object('dep_types', 'FS,SS,FF,SF'),
        'Migration 9484: stage links carry dependency type and lag; analysis only, no date changes.');
