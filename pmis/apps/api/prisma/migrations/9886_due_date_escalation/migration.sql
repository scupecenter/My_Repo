-- 9886_due_date_escalation: completes R3 due-date reminders (9885) with overdue escalation.
-- Mirror: db/sql/9886_due_date_escalation.sql (byte-identical).
-- 9885 already sends due-soon notices to the holder. This adds overdue notices to the holder and an
-- escalation ladder to the region escalation targets, with quiet hours and channel settings.
-- Settings: due_dates.escalation {enabled:false, overdue_days[], escalate_after_days, quiet_start, quiet_end,
-- channels{in_app,email,push}}. External channels stay off; in-app only is written here and the existing
-- notification preferences decide any further delivery. No new table, no permission widened.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('due_dates.escalation',
  '{"enabled": false, "overdue_days": [1, 3, 7], "escalate_after_days": 3, "quiet_start": 22, "quiet_end": 7, "channels": {"in_app": true, "email": false, "push": false}, "version": 0}'::jsonb,
  'Due-date overdue reminders and escalation (9886): ladder, quiet hours and channels. Off by default; external channels off.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION due_date_escalation_policy() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'due_dates.escalation'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION due_date_quiet_now(p_now timestamptz, p_policy jsonb) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE h integer := extract(hour FROM p_now AT TIME ZONE current_setting('TimeZone'))::integer;
  qs integer := coalesce(nullif(p_policy ->> 'quiet_start', '')::integer, 22);
  qe integer := coalesce(nullif(p_policy ->> 'quiet_end', '')::integer, 7);
BEGIN
  IF qs = qe THEN RETURN false; END IF;
  IF qs < qe THEN RETURN h >= qs AND h < qe; END IF;
  RETURN h >= qs OR h < qe;
END $$;

-- One notice per (person, record, due date, overdue bucket) via the link anchor; repeats write nothing.
CREATE OR REPLACE FUNCTION due_date_escalation_scan(p_now timestamptz DEFAULT now()) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: no GRANT to pmis_app or sham_app, only the worker (the hourly notif_policy_tick, as pmis_definer) calls it.
DECLARE pol jsonb := public.due_date_escalation_policy(); today date := public.cal_today();
  n integer := 0; k integer; esc_after integer;
BEGIN
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  IF NOT coalesce((pol -> 'channels' ->> 'in_app')::boolean, true) THEN RETURN 0; END IF;
  IF public.due_date_quiet_now(p_now, pol) THEN RETURN 0; END IF;
  esc_after := coalesce(nullif(pol ->> 'escalate_after_days', '')::integer, 3);
  PERFORM set_config('app.region_ids', '*', true);
  CREATE TEMP TABLE IF NOT EXISTS _overdue_src (src text, ref uuid, region_id integer, who uuid, label text, due date, link text, module_key text) ON COMMIT DROP;
  DELETE FROM _overdue_src;
  INSERT INTO _overdue_src SELECT 'snag', s.id, s.region_id, coalesce(s.ball_in_court_user_id, s.raised_by),
    coalesce(s.title, left(s.description, 60)), s.target_date, '/sites/' || s.site_id::text, 'sites'
    FROM public.snags s WHERE s.target_date IS NOT NULL AND s.target_date < today AND s.status::text IN ('open', 'fix_uploaded', 'in_review');
  -- Register sources read register_records directly (the typed projections are retired, 3991/4924). Task due/overdue
  -- notices are the separate task reminder's job; this scan never writes a second task notice.
  INSERT INTO _overdue_src SELECT 'issue', r.entity_id, r.region_id,
    CASE WHEN r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'owner_user')::uuid END,
    coalesce(r.data ->> 'pending_issue', '?'), public.p4a_date(r.data ->> 'due_date'), '/sites/' || r.site_id::text, 'sites'
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'issues' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL AND x.site_id IS NOT NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'due_date') < today AND r.data ->> 'owner_user' ~* '^[0-9a-f-]{36}$'
      AND public.p4a_status(r.data ->> 'issue_status')::text IN ('open', 'in_progress');
  INSERT INTO _overdue_src SELECT 'risk_review', r.entity_id, r.region_id,
    coalesce(CASE WHEN r.data ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'risk_owner_user')::uuid END,
             CASE WHEN r.custom ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.custom ->> 'risk_owner_user')::uuid END),
    left(coalesce(r.data ->> 'risk_statement', '?'), 60), public.p4a_date(r.data ->> 'next_review_date'), '/risks', NULL::text
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'risks' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'next_review_date') < today
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
      AND public.p4a_status(r.data ->> 'status')::text IN ('open', 'in_progress')
      AND coalesce(r.data ->> 'risk_owner_user', r.custom ->> 'risk_owner_user', '') ~* '^[0-9a-f-]{36}$';
  INSERT INTO _overdue_src SELECT 'risk_target', r.entity_id, r.region_id,
    coalesce(CASE WHEN r.data ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.data ->> 'risk_owner_user')::uuid END,
             CASE WHEN r.custom ->> 'risk_owner_user' ~* '^[0-9a-f-]{36}$' THEN (r.custom ->> 'risk_owner_user')::uuid END),
    left(coalesce(r.data ->> 'risk_statement', '?'), 60), public.p4a_date(r.data ->> 'target_date'), '/risks', NULL::text
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'risks' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    WHERE public.p4a_date(r.data ->> 'target_date') < today
      AND public.p4a_num(r.data -> 'probability') IS NOT NULL AND public.p4a_num(r.data -> 'impact') IS NOT NULL
      AND public.p4a_status(r.data ->> 'status')::text IN ('open', 'in_progress')
      AND coalesce(r.data ->> 'risk_owner_user', r.custom ->> 'risk_owner_user', '') ~* '^[0-9a-f-]{36}$';
  INSERT INTO _overdue_src SELECT 'meeting_action', r.entity_id, r.region_id,
    CASE WHEN a.x ->> 'owner' ~* '^[0-9a-f-]{36}$' THEN (a.x ->> 'owner')::uuid END,
    left(coalesce(a.x ->> 'description', '?'), 60), public.p4a_date(a.x ->> 'due_date'), '/meetings/' || r.entity_id::text, NULL::text
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
          WHERE x.register_key = 'meetings' AND x.state = 'approved' AND x.is_current AND x.voided_at IS NULL
          ORDER BY x.entity_id, x.version_no DESC) r
    CROSS JOIN LATERAL jsonb_array_elements(coalesce(r.data -> 'action_items_list', '[]'::jsonb)) AS a(x)
    WHERE public.p4a_date(a.x ->> 'due_date') < today AND a.x ->> 'owner' ~* '^[0-9a-f-]{36}$'
      AND coalesce(a.x ->> 'status', 'Open') NOT IN (SELECT v.code FROM public.list_values v WHERE v.catalogue_code = 'ActionStatus' AND 'closed' = ANY (v.groups));
  INSERT INTO _overdue_src SELECT 'document', d.id, d.region_id, t.ball_in_court_user_id,
    coalesce(d.candidate_label, 'document'), d.valid_to, '/sites/' || d.site_id::text, 'sites'
    FROM public.document_slots d JOIN public.task_instances t ON t.id = d.task_id
    WHERE d.valid_to IS NOT NULL AND d.valid_to < today AND d.status::text = 'approved' AND t.ball_in_court_user_id IS NOT NULL;

  -- holder notices at the configured overdue buckets
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT x.who, 'in_app'::public."NotifyChannel", 'due_date_overdue', 'Overdue',
    x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (today - x.due)::text || ' days overdue).',
    x.link || '#overdue-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text,
    x.region_id, x.module_key
  FROM _overdue_src x
  JOIN public.users u ON u.id = x.who AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE x.who IS NOT NULL
    AND (today - x.due) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'overdue_days', '[1,3,7]'::jsonb)))::integer)
    AND (x.region_id IS NULL OR public.wf_user_in_scope(x.who, x.region_id))
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = x.who AND nt.kind = 'due_date_overdue'
      AND nt.link = x.link || '#overdue-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;

  -- escalation ladder: region escalation targets once past the threshold, once per bucket
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT g.user_id, 'in_app'::public."NotifyChannel", 'due_date_escalation', 'Overdue escalation',
    x.label || ' (' || x.src || '): due ' || x.due::text || ' (' || (today - x.due)::text || ' days overdue).',
    x.link || '#escalation-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text,
    x.region_id, x.module_key
  FROM _overdue_src x
  CROSS JOIN LATERAL public.notif_escalation_targets(x.region_id) g
  WHERE x.region_id IS NOT NULL AND (today - x.due) >= esc_after
    AND (today - x.due) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'overdue_days', '[1,3,7]'::jsonb)))::integer)
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt WHERE nt.user_id = g.user_id AND nt.kind = 'due_date_escalation'
      AND nt.link = x.link || '#escalation-' || x.src || '-' || x.ref::text || '-' || x.due::text || '-' || (today - x.due)::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := n + k;
  RETURN n;
END $$;

GRANT SELECT ON public.settings, public.users, public.snags, public.register_records, public.list_values,
  public.document_slots, public.task_instances TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['due_date_escalation_policy()', 'due_date_quiet_now(timestamptz,jsonb)', 'due_date_escalation_scan(timestamptz)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Settings UI exposure + hourly tick wiring (completeness): the escalation policy above is edited
-- through GET/PUT /settings/due-date-escalation (doors below, admin.settings, reason, If-Match,
-- audit), and due_date_escalation_scan() is called by the hourly notif_policy_tick (patched in
-- place, the 9885 pattern). The scan stays off unless due_dates.escalation.enabled is true;
-- email/push channels cannot be switched on here (external activation stays off), in-app only.
CREATE OR REPLACE FUNCTION due_date_escalation_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'due date escalation: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'due_dates.escalation';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'overdue_days', coalesce(v -> 'overdue_days', '[1,3,7]'::jsonb),
    'escalate_after_days', coalesce((v ->> 'escalate_after_days')::integer, 3),
    'quiet_start', coalesce((v ->> 'quiet_start')::integer, 22),
    'quiet_end', coalesce((v ->> 'quiet_end')::integer, 7),
    'channels', jsonb_build_object(
      'in_app', coalesce((v -> 'channels' ->> 'in_app')::boolean, true),
      'email', false, 'push', false),
    'version', coalesce((v ->> 'version')::integer, 0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

CREATE OR REPLACE FUNCTION admin_set_due_date_escalation(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; x jsonb; i integer; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.due_date_escalation_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.') || '[]'::jsonb));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    x := p_body -> k;
    IF k = 'enabled' THEN
      IF jsonb_typeof(x) <> 'boolean' THEN errs := errs || public.reg_err_item('/enabled', 'invalid', 'true or false.'); END IF;
    ELSIF k = 'overdue_days' THEN
      IF jsonb_typeof(x) <> 'array' OR jsonb_array_length(x) NOT BETWEEN 1 AND 6 THEN
        errs := errs || public.reg_err_item('/overdue_days', 'invalid', '1 to 6 whole numbers from 1 to 90.');
      ELSE
        FOR i IN 0 .. jsonb_array_length(x) - 1 LOOP
          IF jsonb_typeof(x -> i) <> 'number' OR ((x -> i) #>> '{}') !~ '^[0-9]+$' OR ((x -> i) #>> '{}')::integer NOT BETWEEN 1 AND 90 THEN
            errs := errs || public.reg_err_item('/overdue_days/' || i, 'invalid', 'A whole number from 1 to 90.'); END IF;
        END LOOP;
      END IF;
    ELSIF k = 'escalate_after_days' THEN
      IF jsonb_typeof(x) <> 'number' OR (x #>> '{}') !~ '^[0-9]+$' OR (x #>> '{}')::integer > 90 THEN
        errs := errs || public.reg_err_item('/escalate_after_days', 'invalid', 'A whole number from 0 to 90.'); END IF;
    ELSIF k IN ('quiet_start', 'quiet_end') THEN
      IF jsonb_typeof(x) <> 'number' OR (x #>> '{}') !~ '^[0-9]+$' OR (x #>> '{}')::integer > 23 THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', 'A whole number from 0 to 23.'); END IF;
    ELSIF k = 'channels' THEN
      IF jsonb_typeof(x) <> 'object' THEN
        errs := errs || public.reg_err_item('/channels', 'invalid', 'An object.');
      ELSE
        IF x ? 'in_app' AND jsonb_typeof(x -> 'in_app') <> 'boolean' THEN
          errs := errs || public.reg_err_item('/channels/in_app', 'invalid', 'true or false.'); END IF;
        IF coalesce((x ->> 'email')::boolean, false) OR coalesce((x ->> 'push')::boolean, false) THEN
          errs := errs || public.reg_err_item('/channels', 'invalid', 'External channels stay off; in-app only.'); END IF;
        IF EXISTS (SELECT 1 FROM jsonb_object_keys(x) kk WHERE kk NOT IN ('in_app', 'email', 'push')) THEN
          errs := errs || public.reg_err_item('/channels', 'unknown_key', 'Unknown key.'); END IF;
      END IF;
    ELSE
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  after := (cur - 'updated_at' - 'updated_by') || p_body
    || jsonb_build_object('channels', jsonb_build_object(
         'in_app', coalesce((p_body -> 'channels' ->> 'in_app')::boolean, (cur -> 'channels' ->> 'in_app')::boolean, true),
         'email', false, 'push', false),
         'version', (cur ->> 'version')::integer + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('due_dates.escalation', after, 'Due-date overdue reminders and escalation (9886): ladder, quiet hours and channels. Off by default; external channels off.', public.app_actor(), clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('due_date_escalation_update', 'setting', 'due_dates.escalation', before, after, btrim(p_reason));
  RETURN public.due_date_escalation_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['due_date_escalation_json()', 'admin_set_due_date_escalation(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Hourly tick: the notification policy tick calls the escalation scan (in-app only; the scan
-- returns 0 while due_dates.escalation.enabled is false, which is the seeded default).
DO $$
DECLARE def text; anchor text := E'  -- a level nobody can act on:';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('due_date_escalation_scan' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, anchor, E'  IF enabled THEN PERFORM public.due_date_escalation_scan(p_now); END IF;\n' || anchor);
  END IF;
END $$;

-- Central notifications unit: the two kinds join notif_catalogue() (ord 71/72, after due_date at 70) so the policy
-- matrix governs them (in-app/email channels and recipient columns), mail_kind_catalogue() so Settings can offer
-- them for mail, and outbound_event_kinds() so a destination may list them. Nothing is sent by listing alone:
-- the escalation switch, the policy gate and each destination's own choice still decide.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''due_date_overdue''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (71, ''due_date_overdue'', ''sla'', ''Due date overdue'', ''تجاوز موعد الاستحقاق'', ''due_date_overdue'', ARRAY[''holder''], false, false, false, false),\n    (72, ''due_date_escalation'', ''sla'', ''Due date overdue escalation'', ''تصعيد تجاوز موعد الاستحقاق'', ''due_date_escalation'', ARRAY[''team_lead''], false, false, false, false)' || anchor);
  END IF;
END $$;

-- Full redefinition with the complete list (the 0824 list, alert_rule from 1070, and the three due-date kinds):
-- an in-place patch of this function did not take effect in the test database, so the list is stated outright.
CREATE OR REPLACE FUNCTION public.mail_kind_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $f$
  SELECT jsonb_agg(jsonb_build_object('kind', k, 'recommended', ord <= 6) ORDER BY ord)
  FROM unnest(ARRAY[
    'task_assigned', 'register_assigned', 'snag_review', 'task_rejected', 'register_rejected', 'snag_rejected',
    'email_change_decided', 'email_change_requested', 'followed_change', 'gate_closed_again', 'holiday_tentative', 'import_batch', 'levels_converted', 'mention',
    'no_eligible_holder', 'order_team_mismatch', 'party_type_review', 'permit_transferred', 'phone_change_decided', 'phone_change_requested', 'site_draft_approved',
    'site_draft_assigned', 'site_draft_returned', 'site_region_moved', 'sla_negative_duration', 'snag_closed', 'snag_raised', 'team_safety_cert',
    'absence_alert', 'reassigned',
    'mfa_exemption', 'assignment_request',
    'daily_plan_reminder',
    'triage_decision',
    'trip_request', 'trip_assigned', 'trip_vehicle_issued', 'trip_advance_issued', 'trip_letter_issued', 'trip_escalation',
    'expiry_radar', 'approval_digest', 'weekly_digest',
    'structure_proposal', 'structure_decision', 'export_ready', 'daily_digest', 'company_document',
    'alert_rule', 'due_date', 'due_date_overdue', 'due_date_escalation'
  ]) WITH ORDINALITY AS t(k, ord)
$f$;
ALTER FUNCTION public.mail_kind_catalogue() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION public.mail_kind_catalogue() FROM PUBLIC;

DO $$
DECLARE def text; k text; extra text := '';
BEGIN
  def := pg_get_functiondef('public.outbound_event_kinds()'::regprocedure);
  FOREACH k IN ARRAY ARRAY['due_date_overdue', 'due_date_escalation'] LOOP
    IF position(quote_literal(k) IN def) = 0 THEN extra := extra || ', ' || quote_literal(k); END IF;
  END LOOP;
  IF extra <> '' THEN
    IF position(']::text[]' IN def) = 0 THEN RAISE EXCEPTION 'outbound_event_kinds(): the end of the list was not found'; END IF;
    EXECUTE replace(def, ']::text[]', extra || ']::text[]');
  END IF;
END $$;
