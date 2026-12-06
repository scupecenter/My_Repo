-- 8101_cpm_float: full critical-path method settings and dependency type/lag on the site stage links (2740).
--   1. Setting planning.cpm governs the timeline CPM analysis (apps/web/src/lib/cpm.ts): enabled, recalculation
--      (on_change / manual / nightly), calendar (working / calendar), weekend days, near-critical float
--      threshold, and whether float, baseline variance and what-if are shown. Seeded once; an admin edit is
--      never overwritten. Analysis only: no workflow date is changed by CPM.
--   2. site_stage_links gains dep_type (FS / SS / FF / SF, default FS) and lag_days (default 0, negative is a
--      lead) so a drawn link carries the dependency the CPM engine computes with. Existing links keep FS/0,
--      which is exactly how they were drawn before. site_stage_links_list() returns both fields.
-- Mirror: apps/api/prisma/migrations/8101_cpm_float/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('planning.cpm',
        '{"enabled": true, "recalculation": "on_change", "calendar": "working", "weekendDays": [5, 6], "nearCriticalFloatDays": 0, "showFloat": true, "showBaselineVariance": true, "allowWhatIf": true}'::jsonb,
        'Critical-path analysis on the site timeline: recalculation mode, working calendar, near-critical float threshold, float/baseline-variance/what-if display. Analysis only; no date changes.',
        now())
ON CONFLICT (key) DO NOTHING;

ALTER TABLE public.site_stage_links ADD COLUMN IF NOT EXISTS dep_type text NOT NULL DEFAULT 'FS'
  CHECK (dep_type IN ('FS', 'SS', 'FF', 'SF'));
ALTER TABLE public.site_stage_links ADD COLUMN IF NOT EXISTS lag_days integer NOT NULL DEFAULT 0
  CHECK (lag_days BETWEEN -365 AND 365);
COMMENT ON COLUMN public.site_stage_links.dep_type IS '8101: dependency type for CPM (FS finish-start, SS start-start, FF finish-finish, SF start-finish).';
COMMENT ON COLUMN public.site_stage_links.lag_days IS '8101: dependency lag in days for CPM; negative is a lead.';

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
VALUES ('cpm_float_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'planning.cpm', 'dep_types', 'FS,SS,FF,SF'),
        'Migration 8101: CPM settings seeded and stage links carry dependency type and lag; analysis only, no date changes.');
