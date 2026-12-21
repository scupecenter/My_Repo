-- 9885_due_date_alerts: R3 Due dates (design = Instinct as tech lead). Off by default. Notify only.
--   ui.features gains the section `due_dates`: {enabled, lead_days[] (0..90, up to 6 values), snag, issue, risk, meeting_action, document} (the five source switches).
--   due_date_alerts(timestamptz): a new function (not the expiry radar), definer only, no grant, no table, no trigger. The hourly notif_policy_tick (patched in place) calls it; it does
--   nothing before 07:00 local time, so the notices land in the morning, and it is safe to repeat: one notice per (person, record, due date, lead day).
--   Sources and who is told (only active, not break-glass, in scope of the region, the visibility check wf_user_in_scope):
--     snag.target_date (open, fix uploaded, in review): the person holding the snag, else who raised it.
--     issues register due_date (open or in progress): the issue owner (owner_user). The register record is the store; the typed projection is retired (3991/4924).
--     risks register next_review_date and target_date (open or in progress, assessed only): the person in the risk's risk_owner_user field.
--     meetings register action_items_list due_date (not closed): the action owner.
--     document_slots.valid_to (approved): the holder of the task the slot belongs to; a slot without a task tells the Team Leads of its region.
--   Kind 'due_date' joins notif_catalogue() (ord 70). The old date_approaching alert rules for register date fields (0700) stay as they are.
-- Mirror: apps/api/prisma/migrations/9885_due_date_alerts/migration.sql (byte-identical).
-- The late number is deliberate: this migration patches notif_policy_tick / notif_catalogue / ui_features in place, so it must run after their latest full definitions (3150 / 0145 / the section patches), never before them.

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
    INSERT INTO _due_src SELECT 'issue', r.entity_id, r.region_id,
      CASE WHEN r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'owner_user')::uuid END,
      coalesce(r.data ->> 'pending_issue', '?'), public.p4a_date(r.data ->> 'due_date'), '/sites/' || r.site_id::text, 'sites', false
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'issues' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL AND x.site_id IS NOT NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'due_date') IS NOT NULL AND r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$'
      AND public.p4a_status(r.data ->> 'issue_status')::text IN ('open', 'in_progress');
  END IF;
  IF coalesce((cfg ->> 'risk')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'risk_review', r.entity_id, r.region_id,
      coalesce(CASE WHEN r.data ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'risk_owner_user')::uuid END,
               CASE WHEN r.custom ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.custom ->> 'risk_owner_user')::uuid END),
      left(coalesce(r.data ->> 'risk_statement', '?'), 60), public.p4a_date(r.data ->> 'next_review_date'), '/risks', NULL::text, false
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'risks' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'next_review_date') IS NOT NULL
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
      AND public.p4a_status(r.data ->> 'status')::text IN ('open', 'in_progress')
      AND coalesce(r.data ->> 'risk_owner_user', r.custom ->> 'risk_owner_user', '') ~* '^[0-9a-f-]{36}$';
    INSERT INTO _due_src SELECT 'risk_target', r.entity_id, r.region_id,
      coalesce(CASE WHEN r.data ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'risk_owner_user')::uuid END,
               CASE WHEN r.custom ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.custom ->> 'risk_owner_user')::uuid END),
      left(coalesce(r.data ->> 'risk_statement', '?'), 60), public.p4a_date(r.data ->> 'target_date'), '/risks', NULL::text, false
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'risks' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'target_date') IS NOT NULL
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
      AND public.p4a_status(r.data ->> 'status')::text IN ('open', 'in_progress')
      AND coalesce(r.data ->> 'risk_owner_user', r.custom ->> 'risk_owner_user', '') ~* '^[0-9a-f-]{36}$';
  END IF;
  IF coalesce((cfg ->> 'meeting_action')::boolean, true) THEN
    INSERT INTO _due_src SELECT 'meeting_action', r.entity_id, r.region_id,
      CASE WHEN a.x ->> 'owner' ~* '^[0-9a-f-]{36}$' THEN (a.x ->> 'owner')::uuid END,
      left(coalesce(a.x ->> 'description', '?'), 60), public.p4a_date(a.x ->> 'due_date'), '/meetings/' || r.entity_id::text, NULL::text, false
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'meetings' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.data -> 'action_items_list', '[]'::jsonb)) AS a(x)
    WHERE public.p4a_date(a.x ->> 'due_date') IS NOT NULL AND a.x ->> 'owner' ~* '^[0-9a-f-]{36}$'
      AND coalesce(a.x ->> 'status', 'Open') NOT IN (SELECT v.code FROM public.list_values v WHERE v.catalogue_code = 'ActionStatus' AND 'closed' = ANY (v.groups));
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

-- The kind joins mail_kind_catalogue() (the 1070 in-place pattern), so Settings can offer it for mail; not recommended, nothing is mailed until an admin lists it.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.mail_kind_catalogue()'::regprocedure);
  IF position('''due_date''' IN def) = 0 THEN
    IF def !~ E'\\n\\s*\\]\\) WITH ORDINALITY' THEN RAISE EXCEPTION 'mail_kind_catalogue: the end of the kind list was not found'; END IF;
    def := regexp_replace(def, E'(\\n\\s*)\\]\\) WITH ORDINALITY', E',\\1  ''due_date''\\1]) WITH ORDINALITY');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('due_date_alerts_applied', 'workflow', NULL, jsonb_build_object('function', 'due_date_alerts(timestamptz), definer only', 'kind', 'due_date'),
        'R3 Due dates (migration 9885): reminders for snag, issue, risk, meeting action and document due dates at 07:00; off by default, notify only.');
