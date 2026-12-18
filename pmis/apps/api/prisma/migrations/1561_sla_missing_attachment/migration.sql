-- 1561_sla_missing_attachment: S3 of the SLA block (design = Instinct as tech lead). The switch `missing_attachment` and the share `missing_after_pct`
-- are keys of the ui.features section sla_alerts defined in 1560. Off by default.
--   A started step (state 'entry') that still lacks a mandatory attachment, after `missing_after_pct` percent of its SLA duration, alerts the person holding it, once per opening.
--   The missing attachments come from sla_missing_slots(task), the same rule as wf_missing_slots(task) that blocks the submit (same two parts, same filters), so the alert and the block
--   never disagree. wf_missing_slots answers an empty list unless the session region set covers the step. Since the verified session context (0069) that set comes from the signed context
--   only (the app.region_ids setting is read just by migrations), and the hourly job has no user, so it would always answer empty. sla_missing_slots is the same rule without the session
--   region gate: definer only, called by this job only; the recipients are still limited to people in scope of the step's region (wf_user_in_scope).
--   Recipients: the person holding the step (ball_in_court_user_id, else the people eligible at the entry level), active and in scope of the step's region. No Team Lead copy: this
--   one is for the owner of the step.
--   sla_missing_attachment_alerts(timestamptz) is called by the hourly notif_policy_tick (patched in place). The kind joins notif_catalogue(). Definer only: no grant, no table, no trigger.
-- Mirror: apps/api/prisma/migrations/1561_sla_missing_attachment/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION sla_missing_slots(p_task uuid) RETURNS text[]
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r text[];
BEGIN
  PERFORM public.doc_sync_task_slots_core(p_task);
  SELECT coalesce(array_agg(DISTINCT x.code ORDER BY x.code), ARRAY[]::text[]) INTO r FROM (
    SELECT dt.code FROM public.document_slots s
      JOIN public.document_types dt ON dt.id = s.doc_type_id
      LEFT JOIN public.document_type_versions v ON v.id = s.doc_type_version_id
    WHERE s.task_id = p_task AND s.status::text IN ('missing', 'rejected') AND coalesce(v.is_mandatory, dt.is_mandatory)
      AND NOT public.doc_twin_holds(s.id)
    UNION
    SELECT dt.code FROM public.task_instances t
      JOIN public.document_type_placements pl ON pl.task_def_id = t.task_def_id AND pl.kind = 'task'
      JOIN public.document_types dt ON dt.id = pl.doc_type_id AND dt.is_active AND dt.is_mandatory AND NOT dt.lib_managed
    WHERE t.id = p_task
      AND NOT EXISTS (SELECT 1 FROM public.document_slots s WHERE s.task_id = t.id AND s.doc_type_id = dt.id AND s.status IN ('uploaded', 'in_review', 'approved'))
      AND (dt.condition_rule IS NULL OR EXISTS (SELECT 1 FROM public.document_slots s WHERE s.task_id = t.id AND s.doc_type_id = dt.id))
  ) x;
  RETURN r;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION sla_missing_slots(uuid) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION sla_missing_slots(uuid) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION sla_missing_slots(uuid) TO pmis_definer';
END $$;

CREATE OR REPLACE FUNCTION sla_missing_attachment_alerts(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := coalesce(public.ui_features_seed() -> 'sla_alerts', '{}'::jsonb) || coalesce((SELECT value -> 'sections' -> 'sla_alerts' FROM public.settings WHERE key = 'ui.features'), '{}'::jsonb);
  pct integer := coalesce((cfg ->> 'missing_after_pct')::integer, 80);
  old_regions text := coalesce(current_setting('app.region_ids', true), '');
  r record; miss text[]; n integer := 0; k integer;
BEGIN
  IF coalesce((cfg ->> 'missing_attachment')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  PERFORM set_config('app.region_ids', '*', true);
  FOR r IN
    SELECT t.id, t.region_id, t.level_opened_at AS opened, public.wf_label(t.id) AS label, t.ball_in_court_user_id AS holder,
           (SELECT c.id FROM public.task_definitions td JOIN public.matrix_cells c ON c.stage_id = td.stage_id
              WHERE td.id = t.task_def_id AND c.level = 1 AND (c.task_def_id IS NULL OR c.task_def_id = td.id) AND (c.region_id IS NULL OR c.region_id = t.region_id)
              ORDER BY (c.task_def_id IS NOT NULL)::int * 2 + (c.region_id IS NOT NULL)::int DESC, c.id LIMIT 1) AS cell,
           public.cal_workdays_between(public.cal_local_date(t.level_opened_at), public.cal_today(), s.calendar_id) AS wd,
           greatest(1, ceil(s.max_working_days * pct / 100.0)::integer) AS limit_wd
    FROM public.task_instances t JOIN public.sla_rules s ON s.id = t.sla_rule_id
    WHERE t.state::text = 'entry' AND t.level_opened_at IS NOT NULL AND s.max_working_days > 0
  LOOP
    IF r.wd < r.limit_wd THEN CONTINUE; END IF;
    miss := public.sla_missing_slots(r.id);
    IF coalesce(cardinality(miss), 0) = 0 THEN CONTINUE; END IF;
    INSERT INTO public.notifications (user_id, channel, kind, title, body, task_id, link)
    SELECT DISTINCT h.uid, 'in_app'::public."NotifyChannel", 'sla_missing_attachment', 'Attachment missing',
           r.label || ': a required attachment is still missing (' || array_to_string(miss, ', ') || ') after ' || r.wd::text || ' working days.', r.id, '/tasks/' || r.id::text
    FROM (
      SELECT r.holder AS uid WHERE r.holder IS NOT NULL
      UNION
      SELECT e.user_id FROM public.reg_eligible_cell(r.cell, r.region_id, 'sites', 'entry'::public."PermissionLevel") e WHERE r.holder IS NULL AND r.cell IS NOT NULL) h
    JOIN public.users u ON u.id = h.uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
    WHERE public.wf_user_in_scope(h.uid, r.region_id)
      AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = h.uid AND nt.kind = 'sla_missing_attachment' AND nt.task_id = r.id AND nt.created_at >= r.opened);
    GET DIAGNOSTICS k = ROW_COUNT;
    n := n + k;
  END LOOP;
  PERFORM set_config('app.region_ids', old_regions, true);
  RETURN n;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION sla_missing_attachment_alerts(timestamptz) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION sla_missing_attachment_alerts(timestamptz) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION sla_missing_attachment_alerts(timestamptz) TO pmis_definer';
END $$;

-- the hourly step calls it after the not-started alert (patched in place, idempotent)
DO $$
DECLARE def text; anchor text := 'PERFORM public.sla_start_alerts(p_now);';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('sla_missing_attachment_alerts' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the sla_start_alerts call (1560) was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ' PERFORM public.sla_missing_attachment_alerts(p_now);');
  END IF;
END $$;

-- the notice kind joins the notification catalogue (patched in place, idempotent)
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('sla_missing_attachment' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (61, ''sla_missing_attachment'', ''sla'', ''Attachment missing'', ''مرفق مطلوب ناقص'', ''sla_missing_attachment'', ARRAY[''holder''], false, false, false, false)' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('sla_missing_attachment_applied', 'workflow', NULL, jsonb_build_object('function', 'sla_missing_attachment_alerts(timestamptz), definer only', 'kind', 'sla_missing_attachment'),
        'S3 of the SLA block (migration 1561): alert the holder of a started step that still lacks a mandatory attachment, off by default.');
