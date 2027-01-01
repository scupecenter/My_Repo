-- 9115_report2_site_merge_moves (Report 2 R1): site merge moves/classifies every site_id table.
-- Mirror: db/sql/9115_report2_site_merge_moves.sql (kept byte-identical).
-- 0823 moved 16 tables + tasks/baseline and listed 4 stays; other site_id tables
-- (wh_movements, library_generated_docs, daily_plan_rows, plan_freeze_rows, site_weather,
-- watches, task_delay_periods, hlc_pr_links, history tables) were neither moved nor listed
-- in preview/audit, so operational rows stayed on the hidden duplicate silently.
-- Now: clash-free operational tables join site_merge_tables() (library_generated_docs and
-- task_delay_periods carry task_id, so the existing loop makes them follow their task;
-- site_weather is one-row-per-site, so both-sides is a preview conflict like the others);
-- clash-guarded tables (daily_plan_rows, plan_freeze_rows, watches) move only rows whose
-- unique key does not collide on the kept site, the rest are listed as stays;
-- history/audit tables stay and are listed in preview/audit. Nothing is deleted.
-- hlc_pr_links moves explicitly (not via site_merge_tables()): its composite FK
-- (site_id, region_id) -> sites (id, region_id) (#3418/9111) needs region_id set to
-- the kept site's region together with site_id, which the generic loop cannot do.
-- site_merge_preview/admin_merge_sites are patched in place once (9115 marker), raising
-- when an anchor is missing, so a changed upstream function fails loudly, not silently.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION site_merge_tables() RETURNS TABLE (tbl text, one_per_site boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES ('register_records', false), ('procurement_records', false), ('permit_records', false), ('quality_inspections', false), ('issues', false),
    ('snags', false), ('change_requests', false), ('meeting_actions', false), ('warehouse_serials', false), ('acquisition_candidates', false), ('document_slots', false),
    ('rf_design_records', true), ('gecol_records', true), ('hlc_records', true), ('readiness_handover', true), ('as_built_records', true),
    ('wh_movements', false), ('library_generated_docs', false), ('task_delay_periods', false), ('site_weather', true)) v(tbl, one_per_site)
$$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['wh_movements', 'library_generated_docs', 'task_delay_periods', 'site_weather',
                           'daily_plan_rows', 'plan_freeze_rows'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, UPDATE (site_id) ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
  IF to_regclass('public.watches') IS NOT NULL THEN
    GRANT SELECT, UPDATE (site_id, entity_id) ON public.watches TO pmis_definer;
  END IF;
  IF to_regclass('public.hlc_pr_links') IS NOT NULL THEN
    GRANT SELECT, UPDATE (site_id, region_id) ON public.hlc_pr_links TO pmis_definer;
  END IF;
  FOREACH t IN ARRAY ARRAY['admin_overrides', 'audit_field_changes', 'hlc_legacy_migrations', 'levels_conversions',
                           'master_reconciliation_diffs', 'master_reconciliation_rows', 'site_drafts', 'site_gate_events',
                           'site_workflow_migrations', 'status_transitions', 'wh_gate_log'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
END $$;

-- Preview: history tables listed as stays; clash-guarded tables counted move/stay.
DO $$
DECLARE def text; anchor text; hits integer;
BEGIN
  def := pg_get_functiondef('public.site_merge_preview(uuid,uuid,jsonb)'::regprocedure);
  IF position('9115' IN def) = 0 THEN
    anchor := 'ARRAY[''site_snapshots'', ''site_gate_state'', ''site_scope_exceptions'', ''document_site_overrides'']';
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'site_merge_preview: expected one stays list to patch (9115), found %', hits; END IF;
    def := replace(def, anchor,
      'ARRAY[''site_snapshots'', ''site_gate_state'', ''site_scope_exceptions'', ''document_site_overrides'', ''admin_overrides'', ''audit_field_changes'', ''hlc_legacy_migrations'', ''levels_conversions'', ''master_reconciliation_diffs'', ''master_reconciliation_rows'', ''site_drafts'', ''site_gate_events'', ''site_workflow_migrations'', ''status_transitions'', ''wh_gate_log'']');
    anchor := '  RETURN jsonb_build_object(''ok'', jsonb_array_length(conflicts) = 0,';
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'site_merge_preview: expected one return to patch (9115), found %', hits; END IF;
    def := replace(def, anchor, $patch$  -- 9115 hlc_pr_links moves explicitly with region_id (composite site FK, #3418)
  IF to_regclass('public.hlc_pr_links') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.hlc_pr_links x WHERE x.site_id = p_dup;
    IF n > 0 THEN moving := moving || jsonb_build_object('table', 'hlc_pr_links', 'rows', n); END IF;
  END IF;
  -- 9115 clash-guarded tables: rows without a unique-key twin move, twins stay listed
  IF to_regclass('public.daily_plan_rows') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.daily_plan_rows x WHERE x.site_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.daily_plan_rows y WHERE y.plan_id = x.plan_id AND y.site_id = p_keep);
    IF n > 0 THEN moving := moving || jsonb_build_object('table', 'daily_plan_rows', 'rows', n); END IF;
    SELECT count(*) INTO n FROM public.daily_plan_rows x WHERE x.site_id = p_dup
      AND EXISTS (SELECT 1 FROM public.daily_plan_rows y WHERE y.plan_id = x.plan_id AND y.site_id = p_keep);
    IF n > 0 THEN stays := stays || jsonb_build_object('table', 'daily_plan_rows', 'rows', n); END IF;
  END IF;
  IF to_regclass('public.plan_freeze_rows') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.plan_freeze_rows x WHERE x.site_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.plan_freeze_rows y WHERE y.freeze_id = x.freeze_id AND y.milestone_code = x.milestone_code AND y.site_id = p_keep);
    IF n > 0 THEN moving := moving || jsonb_build_object('table', 'plan_freeze_rows', 'rows', n); END IF;
    SELECT count(*) INTO n FROM public.plan_freeze_rows x WHERE x.site_id = p_dup
      AND EXISTS (SELECT 1 FROM public.plan_freeze_rows y WHERE y.freeze_id = x.freeze_id AND y.milestone_code = x.milestone_code AND y.site_id = p_keep);
    IF n > 0 THEN stays := stays || jsonb_build_object('table', 'plan_freeze_rows', 'rows', n); END IF;
  END IF;
  IF to_regclass('public.watches') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.watches x WHERE x.site_id = p_dup
      AND NOT (x.entity_type = 'site' AND EXISTS (SELECT 1 FROM public.watches y WHERE y.user_id = x.user_id AND y.entity_type = 'site' AND y.entity_id = p_keep));
    IF n > 0 THEN moving := moving || jsonb_build_object('table', 'watches', 'rows', n); END IF;
    SELECT count(*) INTO n FROM public.watches x WHERE x.site_id = p_dup
      AND x.entity_type = 'site' AND EXISTS (SELECT 1 FROM public.watches y WHERE y.user_id = x.user_id AND y.entity_type = 'site' AND y.entity_id = p_keep);
    IF n > 0 THEN stays := stays || jsonb_build_object('table', 'watches', 'rows', n); END IF;
  END IF;
$patch$ || anchor);
    EXECUTE def;
  END IF;
END $$;

-- Merge: move the clash-guarded rows (same guards as the preview) before hiding the duplicate.
DO $$
DECLARE def text; anchor text; hits integer;
BEGIN
  def := pg_get_functiondef('public.admin_merge_sites(uuid,uuid,text,jsonb)'::regprocedure);
  IF position('9115' IN def) = 0 THEN
    anchor := '  UPDATE public.sites SET is_active = false, merged_into_site_id = p_keep';
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'admin_merge_sites: expected one hide line to patch (9115), found %', hits; END IF;
    def := replace(def, anchor, $patch$  -- 9115 hlc_pr_links: site_id and region_id move together to the kept site (composite FK #3418)
  IF to_regclass('public.hlc_pr_links') IS NOT NULL THEN
    UPDATE public.hlc_pr_links x SET site_id = p_keep,
      region_id = (SELECT s.region_id FROM public.sites s WHERE s.id = p_keep)
     WHERE x.site_id = p_dup;
    GET DIAGNOSTICS n = ROW_COUNT;
    moved := moved || jsonb_build_object('table', 'hlc_pr_links', 'rows', n);
  END IF;
  -- 9115 clash-guarded tables move rows without a unique-key twin; twins stay on the hidden duplicate
  IF to_regclass('public.daily_plan_rows') IS NOT NULL THEN
    UPDATE public.daily_plan_rows x SET site_id = p_keep WHERE x.site_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.daily_plan_rows y WHERE y.plan_id = x.plan_id AND y.site_id = p_keep);
    GET DIAGNOSTICS n = ROW_COUNT;
    moved := moved || jsonb_build_object('table', 'daily_plan_rows', 'rows', n);
  END IF;
  IF to_regclass('public.plan_freeze_rows') IS NOT NULL THEN
    UPDATE public.plan_freeze_rows x SET site_id = p_keep WHERE x.site_id = p_dup
      AND NOT EXISTS (SELECT 1 FROM public.plan_freeze_rows y WHERE y.freeze_id = x.freeze_id AND y.milestone_code = x.milestone_code AND y.site_id = p_keep);
    GET DIAGNOSTICS n = ROW_COUNT;
    moved := moved || jsonb_build_object('table', 'plan_freeze_rows', 'rows', n);
  END IF;
  IF to_regclass('public.watches') IS NOT NULL THEN
    UPDATE public.watches x SET site_id = p_keep,
      entity_id = CASE WHEN x.entity_type = 'site' THEN p_keep ELSE x.entity_id END
     WHERE x.site_id = p_dup
      AND NOT (x.entity_type = 'site' AND EXISTS (SELECT 1 FROM public.watches y WHERE y.user_id = x.user_id AND y.entity_type = 'site' AND y.entity_id = p_keep));
    GET DIAGNOSTICS n = ROW_COUNT;
    moved := moved || jsonb_build_object('table', 'watches', 'rows', n);
  END IF;
$patch$ || anchor);
    EXECUTE def;
  END IF;
END $$;
