-- 2970_holder_engine: one shared holder engine behind a switch (ENG-22; contract 0.15.2970).
-- Mirror: db/sql/2970_holder_engine.sql (kept identical to prisma/migrations/2970_holder_engine/migration.sql).
--
-- Additive: one setting and functions. No new table, no column, no new policy, no new role, no new permission key.
--   Setting workflow.holder_engine (Settings > Workflow): shared (OFF by default). OFF: wf_eligible runs the body it had in 014, unchanged (kept as wf_eligible_legacy).
--     ON: wf_eligible reads the one shared expansion reg_eligible_cell(cell, region, 'sites', need), the same one registers, snags and the daily plan already use.
--     A task with no region always takes the old body (never widens). ON is refused while holder_engine_diff() lists any task and kind where the two engines differ.
--   (wf_eligible keeps its owner and grants: CREATE OR REPLACE.)
--   Changed only through admin_set_holder_engine (System Admin or a delegate of settings edit for all regions, a reason, If-Match, one audit row holder_engine_update);
--   read by holder_engine_state() (any signed-in user). Same guarded-setting pattern as media.exif_reader (2950).
-- The eight *_require_admin gates and app_actor_is_admin are NOT changed by this migration.

SELECT set_config('app.region_ids', '*', true);
GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('workflow.holder_engine', '{"shared": false}'::jsonb,
        'Holder engine (2970): task holders from the one shared expansion. Off by default. Changed only through admin_set_holder_engine.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_holder_engine ON settings;
DROP TRIGGER IF EXISTS b_settings_holder_engine_update ON settings;
DROP TRIGGER IF EXISTS b_settings_holder_engine_delete ON settings;
CREATE TRIGGER b_settings_holder_engine BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'workflow.holder_engine') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_holder_engine_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'workflow.holder_engine' OR NEW.key = 'workflow.holder_engine') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_holder_engine_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'workflow.holder_engine') EXECUTE FUNCTION settings_guarded_keys();

-- The body of wf_eligible exactly as 014 defines it.
CREATE OR REPLACE FUNCTION wf_eligible_legacy(p_task uuid, p_kind text) RETURNS TABLE (user_id uuid, via_group uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t public.task_instances%ROWTYPE; cell uuid; need public."PermissionLevel";
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND OR NOT public.app_region_check(t.region_id) THEN RETURN; END IF;
  cell := public.wf_cell(p_task, p_kind);
  IF cell IS NULL THEN RETURN; END IF;
  need := p_kind::public."PermissionLevel";
  RETURN QUERY
  WITH ex AS (
    SELECT a.ref_id AS uid, NULL::uuid AS gid
      FROM public.matrix_cell_assignees a WHERE a.cell_id = cell AND a.kind = 'user'
    UNION ALL
    SELECT ua.user_id, NULL::uuid
      FROM public.matrix_cell_assignees a
      JOIN public.roles r ON r.id = a.ref_id AND r.is_active AND r.can_hold_matrix_levels
      JOIN public.user_role_assignments ua ON ua.role_id = r.id
      WHERE a.cell_id = cell AND a.kind = 'role'
        AND ua.valid_from <= now() AND (ua.valid_to IS NULL OR ua.valid_to > now())
        AND ua.permission_level >= need
        AND (ua.all_regions OR EXISTS (SELECT 1 FROM public.user_role_assignment_regions rr WHERE rr.assignment_id = ua.id AND rr.region_id = t.region_id))
        AND (ua.all_modules OR EXISTS (SELECT 1 FROM public.user_role_assignment_modules mm WHERE mm.assignment_id = ua.id AND mm.module_key = 'sites'))
    UNION ALL
    SELECT gm.user_id, g.id
      FROM public.matrix_cell_assignees a
      JOIN public.groups g ON g.id = a.ref_id AND g.is_active
      JOIN public.group_members gm ON gm.group_id = g.id
      WHERE a.cell_id = cell AND a.kind = 'group'
  )
  SELECT ex.uid, (array_agg(ex.gid) FILTER (WHERE ex.gid IS NOT NULL))[1]
  FROM ex
  WHERE public.wf_user_in_scope(ex.uid, t.region_id)
  GROUP BY ex.uid;
END $$;

CREATE OR REPLACE FUNCTION wf_eligible_shared(p_task uuid, p_kind text) RETURNS TABLE (user_id uuid, via_group uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.task_instances%ROWTYPE; cell uuid;
BEGIN
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND OR NOT public.app_region_check(t.region_id) THEN RETURN; END IF;
  IF t.region_id IS NULL THEN RETURN QUERY SELECT * FROM public.wf_eligible_legacy(p_task, p_kind); RETURN; END IF;
  cell := public.wf_cell(p_task, p_kind);
  IF cell IS NULL THEN RETURN; END IF;
  RETURN QUERY SELECT * FROM public.reg_eligible_cell(cell, t.region_id, 'sites', p_kind::public."PermissionLevel");
END $$;

CREATE OR REPLACE FUNCTION holder_engine_cfg() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('shared', coalesce((SELECT (value ->> 'shared') = 'true' FROM public.settings WHERE key = 'workflow.holder_engine'), false))
$$;

CREATE OR REPLACE FUNCTION wf_eligible(p_task uuid, p_kind text) RETURNS TABLE (user_id uuid, via_group uuid)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF (public.holder_engine_cfg() ->> 'shared') = 'true' THEN
    RETURN QUERY SELECT * FROM public.wf_eligible_shared(p_task, p_kind);
  ELSE
    RETURN QUERY SELECT * FROM public.wf_eligible_legacy(p_task, p_kind);
  END IF;
END $$;

-- Every open task and kind where the old and the shared engine give a different set of holders (expected: none).
CREATE OR REPLACE FUNCTION holder_engine_diff() RETURNS TABLE (task_id uuid, kind text, only_legacy integer, only_shared integer)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN QUERY
  SELECT d.tid, d.k,
         (SELECT count(*)::integer FROM public.wf_eligible_legacy(d.tid, d.k) l WHERE NOT EXISTS (SELECT 1 FROM public.wf_eligible_shared(d.tid, d.k) s WHERE s.user_id = l.user_id AND s.via_group IS NOT DISTINCT FROM l.via_group)),
         (SELECT count(*)::integer FROM public.wf_eligible_shared(d.tid, d.k) s WHERE NOT EXISTS (SELECT 1 FROM public.wf_eligible_legacy(d.tid, d.k) l WHERE s.user_id = l.user_id AND s.via_group IS NOT DISTINCT FROM l.via_group))
  FROM (SELECT ti.id AS tid, k FROM public.task_instances ti, unnest(ARRAY['entry', 'review', 'approve']) k
        WHERE ti.state IN ('open', 'entry', 'in_review', 'in_approval')) d
  WHERE EXISTS (SELECT 1 FROM public.wf_eligible_legacy(d.tid, d.k) l WHERE NOT EXISTS (SELECT 1 FROM public.wf_eligible_shared(d.tid, d.k) s WHERE s.user_id = l.user_id AND s.via_group IS NOT DISTINCT FROM l.via_group))
     OR EXISTS (SELECT 1 FROM public.wf_eligible_shared(d.tid, d.k) s WHERE NOT EXISTS (SELECT 1 FROM public.wf_eligible_legacy(d.tid, d.k) l WHERE s.user_id = l.user_id AND s.via_group IS NOT DISTINCT FROM l.via_group));
END $$;

CREATE OR REPLACE FUNCTION holder_engine_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'workflow.holder_engine';
  RETURN public.holder_engine_cfg() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('workflow.holder_engine'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_holder_engine(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb; bad text; n integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN PERFORM public.wfe_err1('/', 'invalid', 'The holder engine settings must be an object.'); END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key WHERE key NOT IN ('shared');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF jsonb_typeof(p_body -> 'shared') IS DISTINCT FROM 'boolean' THEN PERFORM public.wfe_err1('/shared', 'invalid', 'shared is true or false.'); END IF;
  nxt := jsonb_build_object('shared', p_body -> 'shared');
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('workflow.holder_engine', '{"shared": false}'::jsonb, 'Holder engine (2970). Changed only through admin_set_holder_engine.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'workflow.holder_engine' FOR UPDATE;
  cur := public.holder_engine_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('workflow.holder_engine') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the holder engine settings.'));
  END IF;
  IF (nxt ->> 'shared') = 'true' THEN
    SELECT count(*)::integer INTO n FROM public.holder_engine_diff();
    IF n > 0 THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', format('The shared engine gives a different set of holders on %s task and kind pairs. It stays off.', n)));
    END IF;
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'workflow.holder_engine';
  res := public.holder_engine_state();
  PERFORM public.log_audit_write('holder_engine_update', 'setting', 'workflow.holder_engine', cur, public.holder_engine_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['wf_eligible_legacy(uuid,text)', 'wf_eligible_shared(uuid,text)', 'holder_engine_cfg()', 'holder_engine_diff()', 'holder_engine_state()', 'admin_set_holder_engine(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION holder_engine_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_holder_engine(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION wf_eligible_legacy(uuid, text) FROM pmis_app;
    REVOKE ALL ON FUNCTION wf_eligible_shared(uuid, text) FROM pmis_app;
    REVOKE ALL ON FUNCTION holder_engine_cfg() FROM pmis_app;
    REVOKE ALL ON FUNCTION holder_engine_diff() FROM pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('holder_engine_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'workflow.holder_engine', 'read', 'holder_engine_state', 'write', 'admin_set_holder_engine', 'audit', jsonb_build_array('holder_engine_update')),
        'Holder engine switch, set from Settings > Workflow (migration 2970).');
