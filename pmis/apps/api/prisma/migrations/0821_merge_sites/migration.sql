-- 0776_merge_sites (contract 0.15.803): merge a duplicate site into the site that stays (extra item 6). Mirror: db/sql/820_merge_sites.sql (kept byte-identical).
--
-- A duplicate site (for example created twice by an import) is merged into the site that stays. Nothing is deleted and nothing is widened:
--   * sites.merged_into_site_id / merged_at / merged_by: the duplicate is hidden (is_active = false) and points at the site that stays; the row, its tasks, gates,
--     documents and history stay on it, so the audit trail and the old Site ID keep resolving.
--   * site_merge_preview(keep, dup): read only. For each moved table the number of rows that would move, and the conflicts that make the merge refuse.
--   * admin_merge_sites(keep, dup, reason): System Admin (admin.settings), reason, audited with the counts. It refuses when the two sites are the same, are in
--     different regions (the composite site and region keys), the duplicate is already hidden or merged, the site that stays is hidden, or a table that holds one
--     row per site has a row for both sites, or the candidate numbers of the two sites collide.
--   * The tables whose rows MOVE (site_id set to the site that stays, one transaction): register_records and the mirrors procurement_records, permit_records,
--     quality_inspections, issues, snags, change_requests, meeting_actions, warehouse_serials, acquisition_candidates, and the one-row-per-site tables rf_design_records,
--     gecol_records, hlc_records, readiness_handover, as_built_records (only when the site that stays has none).
--   * The audit log is append-only and is never rewritten. Tasks, gates, documents and snapshots of the duplicate stay on the hidden site (listed in the preview as "stays").
-- Rights: the function is owned by pmis_definer; the grants are column-level (UPDATE of site_id) on the moved tables and nothing else. No user permission changes.
ALTER TABLE sites ADD COLUMN IF NOT EXISTS merged_into_site_id uuid REFERENCES sites (id);
ALTER TABLE sites ADD COLUMN IF NOT EXISTS merged_at timestamptz;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS merged_by uuid;
COMMENT ON COLUMN sites.merged_into_site_id IS '0821: the site this duplicate was merged into (the row is hidden, never deleted).';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['register_records', 'procurement_records', 'permit_records', 'quality_inspections', 'issues', 'snags', 'change_requests', 'meeting_actions',
                           'warehouse_serials', 'acquisition_candidates', 'rf_design_records', 'gecol_records', 'hlc_records', 'readiness_handover', 'as_built_records'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, UPDATE (site_id) ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
  GRANT SELECT, UPDATE (is_active, merged_into_site_id, merged_at, merged_by) ON public.sites TO pmis_definer;
END $$;

-- (table, one row per site) pairs that move; the one-row tables are those with a unique site_id
CREATE OR REPLACE FUNCTION site_merge_tables() RETURNS TABLE (tbl text, one_per_site boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES ('register_records', false), ('procurement_records', false), ('permit_records', false), ('quality_inspections', false), ('issues', false),
    ('snags', false), ('change_requests', false), ('meeting_actions', false), ('warehouse_serials', false), ('acquisition_candidates', false),
    ('rf_design_records', true), ('gecol_records', true), ('hlc_records', true), ('readiness_handover', true), ('as_built_records', true)) v(tbl, one_per_site)
$$;

CREATE OR REPLACE FUNCTION site_merge_preview(p_keep uuid, p_dup uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k public.sites%ROWTYPE; d public.sites%ROWTYPE; r record; moving jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; n_dup bigint; n_keep bigint;
  stays jsonb := '[]'::jsonb; c bigint; tn text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO k FROM public.sites WHERE id = p_keep;
  SELECT * INTO d FROM public.sites WHERE id = p_dup;
  IF k.id IS NULL OR d.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'conflicts', jsonb_build_array(jsonb_build_object('code', 'unknown_site'))); END IF;
  IF k.id = d.id THEN conflicts := conflicts || jsonb_build_object('code', 'same_site'); END IF;
  IF k.region_id <> d.region_id THEN conflicts := conflicts || jsonb_build_object('code', 'different_region'); END IF;
  IF NOT k.is_active THEN conflicts := conflicts || jsonb_build_object('code', 'keep_hidden'); END IF;
  IF NOT d.is_active OR d.merged_into_site_id IS NOT NULL THEN conflicts := conflicts || jsonb_build_object('code', 'duplicate_already_hidden'); END IF;
  FOR r IN SELECT * FROM public.site_merge_tables() LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', r.tbl) INTO n_dup USING p_dup;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', r.tbl) INTO n_keep USING p_keep;
    IF n_dup > 0 THEN moving := moving || jsonb_build_object('table', r.tbl, 'rows', n_dup); END IF;
    IF r.one_per_site AND n_dup > 0 AND n_keep > 0 THEN conflicts := conflicts || jsonb_build_object('code', 'both_have_row', 'table', r.tbl); END IF;
  END LOOP;
  IF to_regclass('public.acquisition_candidates') IS NOT NULL THEN
    SELECT count(*) INTO c FROM public.acquisition_candidates a JOIN public.acquisition_candidates b ON b.candidate_no = a.candidate_no AND b.site_id = p_keep WHERE a.site_id = p_dup;
    IF c > 0 THEN conflicts := conflicts || jsonb_build_object('code', 'candidate_no_collision', 'table', 'acquisition_candidates', 'rows', c); END IF;
  END IF;
  FOREACH tn IN ARRAY ARRAY['task_instances', 'document_slots', 'site_gate_state', 'site_snapshots', 'baseline_entries'] LOOP
    IF to_regclass('public.' || tn) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', tn) INTO n_dup USING p_dup;
      IF n_dup > 0 THEN stays := stays || jsonb_build_object('table', tn, 'rows', n_dup); END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', jsonb_array_length(conflicts) = 0, 'keep', jsonb_build_object('id', k.id, 'site_code', k.site_code, 'name', k.name, 'region_id', k.region_id),
    'duplicate', jsonb_build_object('id', d.id, 'site_code', d.site_code, 'name', d.name, 'region_id', d.region_id), 'moves', moving, 'stays', stays, 'conflicts', conflicts);
END $$;

CREATE OR REPLACE FUNCTION admin_merge_sites(p_keep uuid, p_dup uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pv jsonb; m jsonb; moved jsonb := '[]'::jsonb; n bigint;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.sites WHERE id IN (p_keep, p_dup) ORDER BY id FOR UPDATE;
  pv := public.site_merge_preview(p_keep, p_dup);
  IF NOT (pv ->> 'ok')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'merge_refused', pv -> 'conflicts' ->> 0)));
  END IF;
  FOR m IN SELECT * FROM jsonb_array_elements(pv -> 'moves') LOOP
    EXECUTE format('UPDATE public.%I SET site_id = $1 WHERE site_id = $2', m ->> 'table') USING p_keep, p_dup;
    GET DIAGNOSTICS n = ROW_COUNT;
    moved := moved || jsonb_build_object('table', m ->> 'table', 'rows', n);
  END LOOP;
  UPDATE public.sites SET is_active = false, merged_into_site_id = p_keep, merged_at = now(), merged_by = public.app_actor() WHERE id = p_dup;
  PERFORM public.log_audit_write('site_merge', 'site', p_dup::text, jsonb_build_object('site', pv -> 'duplicate'),
    jsonb_build_object('merged_into', pv -> 'keep', 'moved', moved, 'stays', pv -> 'stays'), p_reason, p_keep, (pv -> 'keep' ->> 'region_id')::integer);
  RETURN jsonb_build_object('ok', true, 'keep', pv -> 'keep', 'duplicate', pv -> 'duplicate', 'moved', moved, 'stays', pv -> 'stays');
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_merge_preview(uuid,uuid)', 'admin_merge_sites(uuid,uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
