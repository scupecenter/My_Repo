-- Migration 1490 (item 22, unified Locks page). Additive, no table, no new right.
--   1. locks_overview(): ONE read-only list over the three lock systems: register locks (0103: record and column), entity locks (0565/1470: record and
--      column) and the sequencing locks of sites (0085: the sites whose workflow locks are switched OFF). System Admin only. Enforcement is unchanged.
--   2. ent_lock_check (1470) answers "locked" only to a caller who can see the target. For a target the caller cannot see it returns, and the writer's
--      own visibility check answers 404 as before, so a lock no longer reveals that a site or document exists (the check still runs first).

CREATE OR REPLACE FUNCTION ent_lock_check(p_kind text, p_id uuid, p_data jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE hit text; regs integer[]; reg integer; isg boolean; seen boolean := true;
BEGIN
  -- the switch is read here and not through ent_lock_enabled(): a writer may run with no session (job, import), and that reader needs an actor
  IF p_kind IN ('site', 'document') AND NOT coalesce((SELECT (v.value ->> 'enabled')::boolean FROM public.settings v WHERE v.key = 'locks.' || p_kind || '.enabled'), false) THEN RETURN; END IF;
  IF public.app_user_is_system_admin(public.app_actor()) THEN RETURN; END IF;
  IF p_id IS NOT NULL AND p_kind = 'site' THEN
    SELECT s.region_id INTO reg FROM public.sites s WHERE s.id = p_id;
    regs := public.wf_actor_regions('sites', 'view');
    seen := FOUND AND (regs IS NULL OR reg = ANY (regs));
  ELSIF p_id IS NOT NULL AND p_kind = 'document' THEN
    SELECT s.region_id, s.is_global INTO reg, isg FROM public.document_slots s WHERE s.id = p_id;
    seen := FOUND AND public.app_region_read(isg, reg);
  END IF;
  IF NOT seen THEN RETURN; END IF;
  IF p_id IS NOT NULL AND EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL) THEN
    PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'This record is locked. Only a System Admin can change it, or it must be unlocked first.'));
  END IF;
  IF p_data IS NOT NULL AND jsonb_typeof(p_data) = 'object' THEN
    SELECT c.field_code INTO hit FROM public.entity_column_locks c
    WHERE c.target_kind = p_kind AND c.unlocked_at IS NULL AND p_data ? c.field_code LIMIT 1;
    IF hit IS NOT NULL THEN
      PERFORM public.wf_err('register_locked', jsonb_build_object('detail', 'The column "' || hit || '" is locked.',
        'errors', public.reg_err_item('/' || hit, 'register_locked', 'This column is locked.')));
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION locks_overview() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE items jsonb;
BEGIN
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin sees the list of all locks.'));
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.at DESC), '[]'::jsonb) INTO items FROM (
    SELECT * FROM (
      SELECT 'register'::text AS source, 'record'::text AS scope, l.register_key AS kind, l.record_id::text AS target_id, NULL::text AS field,
             l.register_key || ' ' || left(l.record_id::text, 8) AS label, l.reason, l.locked_at AS at, u.display_name AS by
      FROM public.register_record_locks l LEFT JOIN public.users u ON u.id = l.locked_by WHERE l.unlocked_at IS NULL
      UNION ALL
      SELECT 'register', 'column', c.register_key, NULL, c.field_code, c.register_key || ' / ' || c.field_code, c.reason, c.locked_at, u.display_name
      FROM public.register_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by WHERE c.unlocked_at IS NULL
      UNION ALL
      SELECT 'entity', 'record', l.target_kind, l.target_id::text, NULL,
        CASE l.target_kind WHEN 'wh_item' THEN (SELECT i.item_code FROM public.warehouse_items i WHERE i.id = l.target_id)
          WHEN 'wh_movement' THEN (SELECT m.doc_no FROM public.wh_movements m WHERE m.id = l.target_id)
          WHEN 'daily_plan' THEN (SELECT p.plan_date::text FROM public.daily_plans p WHERE p.id = l.target_id)
          WHEN 'daily_plan_row' THEN (SELECT p.plan_date::text FROM public.daily_plan_rows r JOIN public.daily_plans p ON p.id = r.plan_id WHERE r.id = l.target_id)
          WHEN 'site' THEN (SELECT s.site_code FROM public.sites s WHERE s.id = l.target_id)
          WHEN 'document' THEN (SELECT dt.code || coalesce(' / ' || sl.candidate_label, '') FROM public.document_slots sl JOIN public.document_types dt ON dt.id = sl.doc_type_id WHERE sl.id = l.target_id) END,
        l.reason, l.locked_at, u.display_name
      FROM public.entity_locks l LEFT JOIN public.users u ON u.id = l.locked_by WHERE l.unlocked_at IS NULL
      UNION ALL
      SELECT 'entity', 'column', c.target_kind, NULL, c.field_code, c.target_kind || ' / ' || c.field_code, c.reason, c.locked_at, u.display_name
      FROM public.entity_column_locks c LEFT JOIN public.users u ON u.id = c.locked_by WHERE c.unlocked_at IS NULL
      UNION ALL
      SELECT 'workflow', 'site_open', 'site', s.id::text, NULL, s.site_code, coalesce(s.workflow_locks_reason, ''), coalesce(s.workflow_locks_changed_at, s.created_at), u.display_name
      FROM public.sites s LEFT JOIN public.users u ON u.id = s.workflow_locks_changed_by WHERE s.workflow_locks = false
    ) a ORDER BY a.at DESC LIMIT 1500) x;
  RETURN jsonb_build_object('items', items);
END $$;

DO $$
BEGIN
  ALTER FUNCTION ent_lock_check(text, uuid, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION locks_overview() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION locks_overview() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION locks_overview() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION locks_overview() TO pmis_app;
  END IF;
END $$;
