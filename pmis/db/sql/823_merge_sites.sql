-- 0823_merge_sites (contract 0.15.823): merge a duplicate site into the site that stays (extra item 6). Mirror: db/sql/823_merge_sites.sql (kept byte-identical).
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
--   * Tasks, document slots and baseline entries move too. Where both sites have a row for the same task definition (or baseline milestone) the preview lists the clash with both
--     states and a winner: by default the row with progress; when both have progress nobody is picked silently and the admin chooses per clash (keep, duplicate, progress, newest).
--     The losing row is not deleted: a losing duplicate row stays on the hidden site, a losing row of the site that stays is swapped over to the hidden site (the unique keys
--     (site_id, task_def_id) and (version, site, milestone) become DEFERRABLE, same name and columns, so the swap is one statement). Rows tied to a task (document slots, snags)
--     follow that task. Gate state is derived from the tasks and recomputes; snapshots, scope exceptions and document overrides stay on the hidden duplicate as its own history.
--   * The audit log is append-only and is never rewritten.
-- Rights: the function is owned by pmis_definer; the grants are column-level (UPDATE of site_id) on the moved tables and nothing else. No user permission changes.
ALTER TABLE sites ADD COLUMN IF NOT EXISTS merged_into_site_id uuid REFERENCES sites (id);
ALTER TABLE sites ADD COLUMN IF NOT EXISTS merged_at timestamptz;
ALTER TABLE sites ADD COLUMN IF NOT EXISTS merged_by uuid;
COMMENT ON COLUMN sites.merged_into_site_id IS '0823: the site this duplicate was merged into (the row is hidden, never deleted).';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['register_records', 'procurement_records', 'permit_records', 'quality_inspections', 'issues', 'snags', 'change_requests', 'meeting_actions',
                           'warehouse_serials', 'acquisition_candidates', 'rf_design_records', 'gecol_records', 'hlc_records', 'readiness_handover', 'as_built_records',
                           'task_instances', 'document_slots', 'baseline_entries'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT, UPDATE (site_id) ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
  GRANT SELECT, UPDATE (is_active, merged_into_site_id, merged_at, merged_by) ON public.sites TO pmis_definer;
  -- the preview and the merge only read these (the history that stays with the duplicate, the task definitions for the labels)
  FOREACH t IN ARRAY ARRAY['site_snapshots', 'site_gate_state', 'site_scope_exceptions', 'document_site_overrides', 'task_definitions'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
END $$;

-- The two per-site unique keys become DEFERRABLE (same name, same columns) so a clash can be settled by swapping two rows in one statement.
DO $$
BEGIN
  IF to_regclass('public.task_instances') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'task_instances_site_id_task_def_id_key')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'task_instances_site_id_task_def_id_key') THEN
    DROP INDEX public.task_instances_site_id_task_def_id_key;
    ALTER TABLE public.task_instances ADD CONSTRAINT task_instances_site_id_task_def_id_key UNIQUE (site_id, task_def_id) DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
  IF to_regclass('public.baseline_entries') IS NOT NULL AND EXISTS (SELECT 1 FROM pg_indexes WHERE schemaname = 'public' AND indexname = 'baseline_entries_version_id_site_id_milestone_code_key')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'baseline_entries_version_id_site_id_milestone_code_key') THEN
    DROP INDEX public.baseline_entries_version_id_site_id_milestone_code_key;
    ALTER TABLE public.baseline_entries ADD CONSTRAINT baseline_entries_version_id_site_id_milestone_code_key UNIQUE (version_id, site_id, milestone_code) DEFERRABLE INITIALLY IMMEDIATE;
  END IF;
END $$;

-- (table, one row per site) pairs that move; the one-row tables are those with a unique site_id
CREATE OR REPLACE FUNCTION site_merge_tables() RETURNS TABLE (tbl text, one_per_site boolean)
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT * FROM (VALUES ('register_records', false), ('procurement_records', false), ('permit_records', false), ('quality_inspections', false), ('issues', false),
    ('snags', false), ('change_requests', false), ('meeting_actions', false), ('warehouse_serials', false), ('acquisition_candidates', false), ('document_slots', false),
    ('rf_design_records', true), ('gecol_records', true), ('hlc_records', true), ('readiness_handover', true), ('as_built_records', true)) v(tbl, one_per_site)
$$;

-- Clashes: a task definition (or baseline milestone) that both sites hold a row for. winner is keep | duplicate, or NULL with needs_choice when the choice is the admin's.
-- p_res is [{table, key, choice}], choice one of keep, duplicate, progress (default), newest (tasks only).
CREATE OR REPLACE FUNCTION site_merge_clashes(p_keep uuid, p_dup uuid, p_res jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out jsonb := '[]'::jsonb; r record; m text; w text; nc boolean;
BEGIN
  FOR r IN
    SELECT 'task_instances'::text AS tbl, k.task_def_id::text AS key, td.code || ' ' || td.name_en AS label, k.id AS kid, d.id AS did, k.state::text AS ks, d.state::text AS ds,
           (k.state::text NOT IN ('locked', 'open', 'entry') OR k.actual_start IS NOT NULL OR k.actual_date IS NOT NULL OR k.submitted_date IS NOT NULL
            OR coalesce(k."values", '{}'::jsonb) <> '{}'::jsonb) AS kprog,
           (d.state::text NOT IN ('locked', 'open', 'entry') OR d.actual_start IS NOT NULL OR d.actual_date IS NOT NULL OR d.submitted_date IS NOT NULL
            OR coalesce(d."values", '{}'::jsonb) <> '{}'::jsonb) AS dprog,
           k.updated_at AS ku, d.updated_at AS du
      FROM public.task_instances k
      JOIN public.task_instances d ON d.task_def_id = k.task_def_id AND d.site_id = p_dup
      JOIN public.task_definitions td ON td.id = k.task_def_id
     WHERE k.site_id = p_keep
    UNION ALL
    SELECT 'baseline_entries', k.version_id::text || '/' || k.milestone_code, k.milestone_code, k.id, d.id, coalesce(k.baseline_date::text, ''), coalesce(d.baseline_date::text, ''),
           k.baseline_date IS NOT NULL, d.baseline_date IS NOT NULL, NULL::timestamptz, NULL::timestamptz
      FROM public.baseline_entries k
      JOIN public.baseline_entries d ON d.version_id = k.version_id AND d.milestone_code = k.milestone_code AND d.site_id = p_dup
     WHERE k.site_id = p_keep
    ORDER BY 1, 3
  LOOP
    m := coalesce(nullif(btrim(coalesce((SELECT e ->> 'choice' FROM jsonb_array_elements(coalesce(p_res, '[]'::jsonb)) e
                                          WHERE e ->> 'table' = r.tbl AND e ->> 'key' = r.key LIMIT 1), '')), ''), 'progress');
    w := NULL; nc := false;
    IF m = 'keep' THEN w := 'keep';
    ELSIF m = 'duplicate' THEN w := 'duplicate';
    ELSIF m = 'newest' AND r.ku IS NOT NULL THEN w := CASE WHEN r.du > r.ku THEN 'duplicate' ELSE 'keep' END;
    ELSIF m = 'progress' THEN
      IF r.kprog AND r.dprog THEN nc := true; ELSIF r.dprog THEN w := 'duplicate'; ELSE w := 'keep'; END IF;
    ELSE nc := true; END IF;
    out := out || jsonb_build_object('table', r.tbl, 'key', r.key, 'label', r.label, 'keep_row', r.kid, 'duplicate_row', r.did, 'keep_state', r.ks, 'duplicate_state', r.ds,
      'keep_progress', r.kprog, 'duplicate_progress', r.dprog, 'method', m, 'winner', w, 'needs_choice', nc);
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION site_merge_preview(p_keep uuid, p_dup uuid, p_res jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE k public.sites%ROWTYPE; d public.sites%ROWTYPE; r record; c jsonb; moving jsonb := '[]'::jsonb; conflicts jsonb := '[]'::jsonb; stays jsonb := '[]'::jsonb;
  n_dup bigint; n_keep bigint; n bigint; clashes jsonb; stay_ids uuid[]; tn text; has_task boolean; nc bigint;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO k FROM public.sites WHERE id = p_keep;
  SELECT * INTO d FROM public.sites WHERE id = p_dup;
  IF k.id IS NULL OR d.id IS NULL THEN RETURN jsonb_build_object('ok', false, 'conflicts', jsonb_build_array(jsonb_build_object('code', 'unknown_site'))); END IF;
  IF k.id = d.id THEN conflicts := conflicts || jsonb_build_object('code', 'same_site'); END IF;
  IF k.region_id <> d.region_id THEN conflicts := conflicts || jsonb_build_object('code', 'different_region'); END IF;
  IF NOT k.is_active THEN conflicts := conflicts || jsonb_build_object('code', 'keep_hidden'); END IF;
  IF NOT d.is_active OR d.merged_into_site_id IS NOT NULL THEN conflicts := conflicts || jsonb_build_object('code', 'duplicate_already_hidden'); END IF;
  IF k.workflow_version_id IS DISTINCT FROM d.workflow_version_id THEN conflicts := conflicts || jsonb_build_object('code', 'different_workflow'); END IF;
  clashes := public.site_merge_clashes(p_keep, p_dup, p_res);
  SELECT coalesce(array_agg((e ->> 'duplicate_row')::uuid), '{}'::uuid[]) INTO stay_ids FROM jsonb_array_elements(clashes) e WHERE e ->> 'winner' = 'keep';
  SELECT count(*) INTO nc FROM jsonb_array_elements(clashes) e WHERE (e ->> 'needs_choice')::boolean;
  IF nc > 0 THEN conflicts := conflicts || jsonb_build_object('code', 'choice_needed', 'rows', nc); END IF;
  FOR r IN SELECT * FROM public.site_merge_tables() LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', r.tbl) INTO n_keep USING p_keep;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = 'task_id' AND data_type = 'uuid') INTO has_task;
    IF has_task THEN
      EXECUTE format('SELECT count(*) FROM public.%I x WHERE x.site_id = $1 AND (x.task_id IS NULL OR NOT (x.task_id = ANY($2)))', r.tbl) INTO n_dup USING p_dup, stay_ids;
      EXECUTE format('SELECT count(*) FROM public.%I x WHERE x.site_id = $1', r.tbl) INTO n USING p_dup;
      IF n - n_dup > 0 THEN stays := stays || jsonb_build_object('table', r.tbl, 'rows', n - n_dup); END IF;
    ELSE
      EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', r.tbl) INTO n_dup USING p_dup;
    END IF;
    IF n_dup > 0 THEN moving := moving || jsonb_build_object('table', r.tbl, 'rows', n_dup); END IF;
    IF r.one_per_site AND n_dup > 0 AND n_keep > 0 THEN conflicts := conflicts || jsonb_build_object('code', 'both_have_row', 'table', r.tbl); END IF;
  END LOOP;
  IF to_regclass('public.acquisition_candidates') IS NOT NULL THEN
    SELECT count(*) INTO n FROM public.acquisition_candidates a JOIN public.acquisition_candidates b ON b.candidate_no = a.candidate_no AND b.site_id = p_keep WHERE a.site_id = p_dup;
    IF n > 0 THEN conflicts := conflicts || jsonb_build_object('code', 'candidate_no_collision', 'table', 'acquisition_candidates', 'rows', n); END IF;
  END IF;
  -- tasks and baseline entries: the rows without a twin move; clashes move only when the duplicate wins (and the loser is swapped over)
  FOREACH tn IN ARRAY ARRAY['task_instances', 'baseline_entries'] LOOP
    IF to_regclass('public.' || tn) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', tn) INTO n_dup USING p_dup;
    SELECT count(*) INTO n FROM jsonb_array_elements(clashes) e WHERE e ->> 'table' = tn AND e ->> 'winner' = 'keep';
    IF n_dup - n > 0 THEN moving := moving || jsonb_build_object('table', tn, 'rows', n_dup - n); END IF;
    IF n > 0 THEN stays := stays || jsonb_build_object('table', tn, 'rows', n); END IF;
    SELECT count(*) INTO n FROM jsonb_array_elements(clashes) e WHERE e ->> 'table' = tn AND e ->> 'winner' = 'duplicate';
    IF n > 0 THEN moving := moving || jsonb_build_object('table', tn || ' (swapped, the losing row goes to the duplicate)', 'rows', n); END IF;
  END LOOP;
  FOREACH tn IN ARRAY ARRAY['site_snapshots', 'site_gate_state', 'site_scope_exceptions', 'document_site_overrides'] LOOP
    IF to_regclass('public.' || tn) IS NOT NULL THEN
      EXECUTE format('SELECT count(*) FROM public.%I WHERE site_id = $1', tn) INTO n_dup USING p_dup;
      IF n_dup > 0 THEN stays := stays || jsonb_build_object('table', tn, 'rows', n_dup); END IF;
    END IF;
  END LOOP;
  RETURN jsonb_build_object('ok', jsonb_array_length(conflicts) = 0, 'keep', jsonb_build_object('id', k.id, 'site_code', k.site_code, 'name', k.name, 'region_id', k.region_id),
    'duplicate', jsonb_build_object('id', d.id, 'site_code', d.site_code, 'name', d.name, 'region_id', d.region_id), 'moves', moving, 'stays', stays, 'clashes', clashes, 'conflicts', conflicts);
END $$;

CREATE OR REPLACE FUNCTION admin_merge_sites(p_keep uuid, p_dup uuid, p_reason text, p_res jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pv jsonb; m jsonb; moved jsonb := '[]'::jsonb; n bigint; r record; has_task boolean; tn text;
  stay_ids uuid[]; kids uuid[]; dids uuid[]; bk uuid[]; bd uuid[];
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM 1 FROM public.sites WHERE id IN (p_keep, p_dup) ORDER BY id FOR UPDATE;
  pv := public.site_merge_preview(p_keep, p_dup, p_res);
  IF NOT (pv ->> 'ok')::boolean THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate', 'merge_refused', pv -> 'conflicts' ->> 0)));
  END IF;
  SELECT coalesce(array_agg((e ->> 'duplicate_row')::uuid) FILTER (WHERE e ->> 'table' = 'task_instances' AND e ->> 'winner' = 'keep'), '{}'::uuid[]),
         coalesce(array_agg((e ->> 'keep_row')::uuid) FILTER (WHERE e ->> 'table' = 'task_instances' AND e ->> 'winner' = 'duplicate'), '{}'::uuid[]),
         coalesce(array_agg((e ->> 'duplicate_row')::uuid) FILTER (WHERE e ->> 'table' = 'task_instances' AND e ->> 'winner' = 'duplicate'), '{}'::uuid[])
    INTO stay_ids, kids, dids FROM jsonb_array_elements(pv -> 'clashes') e;
  SELECT coalesce(array_agg((e ->> 'keep_row')::uuid) FILTER (WHERE e ->> 'winner' = 'duplicate'), '{}'::uuid[]),
         coalesce(array_agg((e ->> 'duplicate_row')::uuid) FILTER (WHERE e ->> 'winner' = 'duplicate'), '{}'::uuid[])
    INTO bk, bd FROM jsonb_array_elements(pv -> 'clashes') e WHERE e ->> 'table' = 'baseline_entries';
  SET CONSTRAINTS public.task_instances_site_id_task_def_id_key, public.baseline_entries_version_id_site_id_milestone_code_key DEFERRED;
  -- 1. rows without a twin, then the swaps
  UPDATE public.task_instances SET site_id = p_keep WHERE site_id = p_dup AND NOT (id = ANY(stay_ids)) AND NOT (id = ANY(dids));
  GET DIAGNOSTICS n = ROW_COUNT;
  moved := moved || jsonb_build_object('table', 'task_instances', 'rows', n);
  UPDATE public.task_instances SET site_id = CASE WHEN id = ANY(kids) THEN p_dup ELSE p_keep END WHERE id = ANY(kids) OR id = ANY(dids);
  GET DIAGNOSTICS n = ROW_COUNT;
  moved := moved || jsonb_build_object('table', 'task_instances (swapped rows)', 'rows', n);
  UPDATE public.baseline_entries SET site_id = p_keep
   WHERE site_id = p_dup AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(pv -> 'clashes') e WHERE e ->> 'table' = 'baseline_entries' AND (e ->> 'duplicate_row')::uuid = baseline_entries.id);
  GET DIAGNOSTICS n = ROW_COUNT;
  moved := moved || jsonb_build_object('table', 'baseline_entries', 'rows', n);
  UPDATE public.baseline_entries SET site_id = CASE WHEN id = ANY(bk) THEN p_dup ELSE p_keep END WHERE id = ANY(bk) OR id = ANY(bd);
  GET DIAGNOSTICS n = ROW_COUNT;
  moved := moved || jsonb_build_object('table', 'baseline_entries (swapped rows)', 'rows', n);
  SET CONSTRAINTS public.task_instances_site_id_task_def_id_key, public.baseline_entries_version_id_site_id_milestone_code_key IMMEDIATE;
  -- 2. the other tables; rows tied to a task follow that task
  FOR r IN SELECT * FROM public.site_merge_tables() LOOP
    IF to_regclass('public.' || r.tbl) IS NULL THEN CONTINUE; END IF;
    SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = r.tbl AND column_name = 'task_id' AND data_type = 'uuid') INTO has_task;
    IF has_task THEN
      EXECUTE format('UPDATE public.%I SET site_id = $1 WHERE site_id = $2 AND (task_id IS NULL OR NOT (task_id = ANY($3)))', r.tbl) USING p_keep, p_dup, stay_ids;
      GET DIAGNOSTICS n = ROW_COUNT;
      moved := moved || jsonb_build_object('table', r.tbl, 'rows', n);
      IF cardinality(kids) > 0 THEN
        EXECUTE format('UPDATE public.%I SET site_id = $1 WHERE site_id = $2 AND task_id = ANY($3)', r.tbl) USING p_dup, p_keep, kids;
        GET DIAGNOSTICS n = ROW_COUNT;
        IF n > 0 THEN moved := moved || jsonb_build_object('table', r.tbl || ' (swapped, follow the losing task)', 'rows', n); END IF;
      END IF;
    ELSE
      EXECUTE format('UPDATE public.%I SET site_id = $1 WHERE site_id = $2', r.tbl) USING p_keep, p_dup;
      GET DIAGNOSTICS n = ROW_COUNT;
      moved := moved || jsonb_build_object('table', r.tbl, 'rows', n);
    END IF;
  END LOOP;
  UPDATE public.sites SET is_active = false, merged_into_site_id = p_keep, merged_at = now(), merged_by = public.app_actor() WHERE id = p_dup;
  PERFORM public.log_audit_write('site_merge', 'site', p_dup::text, jsonb_build_object('site', pv -> 'duplicate'),
    jsonb_build_object('merged_into', pv -> 'keep', 'moved', moved, 'stays', pv -> 'stays', 'clashes', pv -> 'clashes'), p_reason, p_keep, (pv -> 'keep' ->> 'region_id')::integer);
  RETURN jsonb_build_object('ok', true, 'keep', pv -> 'keep', 'duplicate', pv -> 'duplicate', 'moved', moved, 'stays', pv -> 'stays', 'clashes', pv -> 'clashes');
END $$;

DO $$
DECLARE f text;
BEGIN
  DROP FUNCTION IF EXISTS public.admin_merge_sites(uuid, uuid, text);
  DROP FUNCTION IF EXISTS public.site_merge_preview(uuid, uuid);
  FOREACH f IN ARRAY ARRAY['site_merge_clashes(uuid,uuid,jsonb)', 'site_merge_preview(uuid,uuid,jsonb)', 'admin_merge_sites(uuid,uuid,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
