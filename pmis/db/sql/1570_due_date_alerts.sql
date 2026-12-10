-- 1570_due_date_alerts: R3 Due dates (design = Instinct as tech lead). Off by default. Notify only.
--   ui.features gains the section `due_dates`: {enabled, lead_days[] (0..90, up to 6 values), snag, issue, risk, meeting_action, document} (the five source switches).
--   due_date_alerts(timestamptz): a new function (not the expiry radar), definer only, no grant, no table, no trigger. The hourly notif_policy_tick (patched in place) calls it; it does
--   nothing before 07:00 local time, so the notices land in the morning, and it is safe to repeat: one notice per (person, record, due date, lead day).
--   Sources and who is told (only active, not break-glass, in scope of the region, the visibility check wf_user_in_scope):
--     snag.target_date (open, fix uploaded, in review): the person holding the snag, else who raised it.
--     issues.due_date (open or in progress): the issue owner.
--     risks.next_review and risks.target_date (open or in progress): the person in the risk's risk_owner_user field.
--     meeting_actions.due_date (open or in progress): the action owner.
--     document_slots.valid_to (approved): the holder of the task the slot belongs to; a slot without a task tells the Team Leads of its region.
--   Kind 'due_date' joins notif_catalogue() (ord 70). The old date_approaching alert rules for register date fields (0700) stay as they are.
-- Mirror: apps/api/prisma/migrations/1570_due_date_alerts/migration.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"field_pwa": {';
  seed_add text := '"due_dates": {"enabled": false, "lead_days": [7, 3, 1, 0], "snag": true, "issue": true, "risk": true, "meeting_action": true, "document": true}, ';
  list_marker text := '''field_pwa'', ';
  list_add text := '''field_pwa'', ''due_dates'', ';
  block_marker text := '  s := p_sections -> ''field_pwa'';';
  block_add text := $blk$  s := p_sections -> 'due_dates';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/due_dates', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('enabled', 'lead_days', 'snag', 'issue', 'risk', 'meeting_action', 'document') THEN
          errs := errs || public.reg_err_item('/sections/due_dates/' || kk, 'unknown_key', 'Unknown key.');
        ELSIF kk = 'lead_days' THEN
          IF jsonb_typeof(s -> kk) IS DISTINCT FROM 'array' OR jsonb_array_length(s -> kk) > 6 OR EXISTS (
               SELECT 1 FROM jsonb_array_elements(s -> kk) dd_v
               WHERE jsonb_typeof(dd_v) IS DISTINCT FROM 'number' OR (dd_v #>> '{}') !~ '^[0-9]{1,2}$' OR (dd_v #>> '{}')::integer > 90) THEN
            errs := errs || public.reg_err_item('/sections/due_dates/lead_days', 'invalid', 'Up to 6 whole numbers from 0 to 90.');
          END IF;
        ELSIF jsonb_typeof(s -> kk) IS DISTINCT FROM 'boolean' THEN
          errs := errs || public.reg_err_item('/sections/due_dates/' || kk, 'invalid', 'true or false.');
        END IF;
      END LOOP;
    END IF;
  END IF;

$blk$;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"due_dates"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no field_pwa section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;
  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/due_dates' IN def) = 0 THEN
    IF position(list_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no section list to patch'; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no field_pwa block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

CREATE OR REPLACE FUNCTION due_date_alerts(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: no GRANT to pmis_app or sham_app, only the worker (the hourly notif_policy_tick, as pmis_definer) calls it.
DECLARE
  cfg jsonb := coalesce((SELECT s.value -> 'sections' -> 'due_dates' FROM public.settings s WHERE s.key = 'ui.features'), '{}'::jsonb);
  leads integer[]; today date := public.cal_today(); n integer := 0; k integer;
  old_regions text := coalesce(current_setting('app.region_ids', true), '');
BEGIN
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  IF extract(hour FROM p_now AT TIME ZONE current_setting('TimeZone')) < 7 THEN RETURN 0; END IF;
  SELECT coalesce(array_agg(v::integer), ARRAY[7, 3, 1, 0]) INTO leads FROM jsonb_array_elements_text(coalesce(cfg -> 'lead_days', '[7,3,1,0]'::jsonb)) v;
  PERFORM set_config('app.region_ids', '*', true);
  CREATE TEMP TABLE IF NOT EXISTS _due_src (src text, ref uuid, region_id integer, who uuid, label text, due date, link text, module_key text, team boolean) ON COMMIT DROP;
  DELETE FROM _due_src;
  IF coalesce((cfg ->> 'snag')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'snag', s.id, s.region_id, coalesce(s.ball_in_court_user_id, s.raised_by), coalesce(s.title, left(s.description, 60)), s.target_date, '/sites/' || s.site_id::text, 'sites', false
    FROM public.snags s WHERE s.target_date IS NOT NULL AND s.status::text IN ('open', 'fix_uploaded', 'in_review');
  END IF;
  IF coalesce((cfg ->> 'issue')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'issue', i.id, i.region_id, i.owner_id, i.title, i.due_date, '/sites/' || i.site_id::text, 'sites', false
    FROM public.issues i WHERE i.due_date IS NOT NULL AND i.owner_id IS NOT NULL AND i.status::text IN ('open', 'in_progress');
  END IF;
  IF coalesce((cfg ->> 'risk')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'risk_review', r.id, r.region_id, (r.custom ->> 'risk_owner_user')::uuid, left(r.statement, 60), r.next_review, '/risks', NULL::text, false
    FROM public.risks r WHERE r.next_review IS NOT NULL AND r.status::text IN ('open', 'in_progress') AND coalesce(r.custom ->> 'risk_owner_user', '') ~ '^[0-9a-f-]{36}$';
    INSERT INTO _due_src SELECT 'risk_target', r.id, r.region_id, (r.custom ->> 'risk_owner_user')::uuid, left(r.statement, 60), r.target_date, '/risks', NULL::text, false
    FROM public.risks r WHERE r.target_date IS NOT NULL AND r.status::text IN ('open', 'in_progress') AND coalesce(r.custom ->> 'risk_owner_user', '') ~ '^[0-9a-f-]{36}$';
  END IF;
  IF coalesce((cfg ->> 'meeting_action')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'meeting_action', a.id, NULL::integer, a.owner_id, left(a.description, 60), a.due_date, '/meetings/' || a.meeting_id::text, NULL::text, false
    FROM public.meeting_actions a WHERE a.due_date IS NOT NULL AND a.owner_id IS NOT NULL AND a.status::text IN ('open', 'in_progress');
  END IF;
  IF coalesce((cfg ->> 'document')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'document', d.id, d.region_id, t.ball_in_court_user_id, coalesce(d.candidate_label, 'document'), d.valid_to, '/sites/' || d.site_id::text, 'sites', t.ball_in_court_user_id IS NULL
    FROM public.document_slots d LEFT JOIN public.task_instances t ON t.id = d.task_id WHERE d.valid_to IS NOT NULL AND d.status::text = 'approved';
  END IF;
  -- the person named by the source
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT x.who, 'in_app'::public."NotifyChannel", 'due_date', 'Due date', x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (x.due - today)::text || ' days).', x.link || '#due-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (x.due - today)::text, x.region_id, x.module_key
  FROM _due_src x JOIN public.users u ON u.id = x.who AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE NOT x.team AND (x.due - today) = ANY (leads) AND (x.region_id IS NULL OR public.wf_user_in_scope(x.who, x.region_id))
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = x.who AND nt.kind = 'due_date'
                    AND nt.link = x.link || '#due-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (x.due - today)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  -- a slot with no task holder: the Team Leads of its region
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'due_date', 'Due date', x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (x.due - today)::text || ' days).', x.link || '#due-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (x.due - today)::text, x.region_id, x.module_key
  FROM _due_src x CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
  WHERE x.team AND x.region_id IS NOT NULL AND (x.due - today) = ANY (leads)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'due_date'
                    AND nt.link = x.link || '#due-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (x.due - today)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  PERFORM set_config('app.region_ids', old_regions, true);
  RETURN n;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION due_date_alerts(timestamptz) OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION due_date_alerts(timestamptz) FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION due_date_alerts(timestamptz) TO pmis_definer';
END $$;

DO $$
DECLARE def text; anchor text := E'  -- a level nobody can act on:';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('due_date_alerts' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, anchor, E'  IF enabled THEN PERFORM public.due_date_alerts(p_now); END IF;\n' || anchor);
  END IF;
END $$;

DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''due_date''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (70, ''due_date'', ''sla'', ''Due date approaching'', ''اقتراب موعد استحقاق'', ''due_date'', ARRAY[''holder''], false, false, false, false)' || anchor);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('due_date_alerts_applied', 'workflow', NULL, jsonb_build_object('function', 'due_date_alerts(timestamptz), definer only', 'kind', 'due_date'),
        'R3 Due dates (migration 1570): reminders for snag, issue, risk, meeting action and document due dates at 07:00; off by default, notify only.');
