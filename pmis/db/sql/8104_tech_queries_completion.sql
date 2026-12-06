-- 8104_tech_queries_completion: completes the Technical Queries & Submittals register (1132).
-- Mirror: db/sql/8104_tech_queries_completion.sql (byte-identical).
-- Additive only. No new table, no grant seeded, no permission widened, external activation off.
-- Settings: tech_queries.policy {enabled:false, review_sla_days, warn_days[], block_linked_task, expiry_lead_days[], open_statuses[]}.
-- Adds the review SLA clock, linked-task blocking check, revision-chain state and a deduped SLA scan
-- (in-app notices only). Contractor/site/task/issue links and the expiry radar entry already exist in 1132;
-- this migration reads those fields, it does not duplicate the register.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('tech_queries.policy',
  '{"enabled": false, "review_sla_days": 14, "warn_days": [3, 1], "block_linked_task": true, "expiry_lead_days": [14, 7, 3, 1], "open_statuses": ["Open", "Submitted", "Rejected"], "version": 0}'::jsonb,
  'Technical Queries & Submittals policy (8104): review SLA clock, warnings, linked-task blocking and expiry lead days. Off by default.', now())
ON CONFLICT (key) DO NOTHING;

-- Keep the expiry radar lead days in step with the policy defaults without removing existing entries.
UPDATE settings
   SET value = jsonb_set(value, '{registers,tech_queries}', '{"field": "due_date", "lead_days": [14, 7, 3, 1]}'::jsonb, true)
 WHERE key = 'expiry.radar' AND jsonb_typeof(value -> 'registers') = 'object';

CREATE OR REPLACE FUNCTION tech_queries_policy() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'tech_queries.policy'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION tech_query_sla_state(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; pol jsonb := public.tech_queries_policy();
  due date; submitted date; status text; sla_days integer; revisions integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record AND register_key = 'tech_queries';
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN
    RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found';
  END IF;
  PERFORM public.reg_require_grant('tech_queries', rec.region_id, 'view');
  due := nullif(rec.data ->> 'due_date', '')::date;
  submitted := nullif(rec.data ->> 'submitted_date', '')::date;
  status := coalesce(rec.data ->> 'status', '');
  sla_days := coalesce(nullif(pol ->> 'review_sla_days', '')::integer, 14);
  SELECT count(*) INTO revisions FROM public.register_records r
   WHERE r.register_key = 'tech_queries' AND r.site_id IS NOT DISTINCT FROM rec.site_id
     AND r.data ->> 'tq_no' = rec.data ->> 'tq_no' AND r.state <> 'voided';
  RETURN jsonb_build_object(
    'record_id', rec.id, 'site_id', rec.site_id, 'region_id', rec.region_id,
    'tq_no', rec.data ->> 'tq_no', 'kind', rec.data ->> 'kind', 'status', status,
    'revision', rec.data ->> 'revision', 'revision_count', revisions,
    'contractor_record_id', rec.data ->> 'contractor_record_id',
    'task_code', rec.data ->> 'task_code', 'issue_record_id', rec.data ->> 'issue_record_id',
    'submitted_date', submitted, 'due_date', due,
    'sla_due_date', CASE WHEN submitted IS NULL THEN due ELSE least(coalesce(due, submitted + sla_days), submitted + sla_days) END,
    'days_left', CASE WHEN due IS NULL THEN NULL ELSE due - public.cal_today() END,
    'open', status = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))),
    'breached', due IS NOT NULL AND due < public.cal_today()
      AND status = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))),
    'blocks_linked_task', coalesce((pol ->> 'block_linked_task')::boolean, true)
      AND nullif(rec.data ->> 'task_code', '') IS NOT NULL
      AND status = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))),
    'labels', jsonb_build_object('en', 'Technical Queries & Submittals', 'ar', 'الاستفسارات الفنية والتسليمات'));
END $$;

CREATE OR REPLACE FUNCTION tech_query_task_blocked(p_site uuid, p_task_code text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.tech_queries_policy();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) OR NOT coalesce((pol ->> 'block_linked_task')::boolean, true) THEN RETURN false; END IF;
  RETURN EXISTS (SELECT 1 FROM public.register_records r
    WHERE r.register_key = 'tech_queries' AND r.site_id = p_site AND r.state <> 'voided' AND r.is_current
      AND r.data ->> 'task_code' = p_task_code
      AND coalesce(r.data ->> 'status', '') = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb))));
END $$;

-- Deduped in-app SLA warnings/breach notices to the holder (else creator). Off unless the policy is enabled.
CREATE OR REPLACE FUNCTION tech_queries_sla_scan() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.tech_queries_policy(); n integer := 0; k integer;
BEGIN
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) THEN RETURN 0; END IF;
  PERFORM set_config('app.region_ids', '*', true);
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, region_id, module_key)
  SELECT DISTINCT coalesce(r.ball_in_court_user_id, r.created_by), 'in_app'::public."NotifyChannel", 'tech_query_sla',
    'Technical query / submittal due', coalesce(r.data ->> 'tq_no', 'Query') || ' (' || coalesce(r.data ->> 'status', '') || ') due ' || (r.data ->> 'due_date') || '.',
    '/registers/tech_queries#sla-' || r.id::text || '-' || (r.data ->> 'due_date') || '-' || ((r.data ->> 'due_date')::date - public.cal_today())::text,
    r.region_id, 'tech_queries'
  FROM public.register_records r
  JOIN public.users u ON u.id = coalesce(r.ball_in_court_user_id, r.created_by)
    AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass
  WHERE r.register_key = 'tech_queries' AND r.state <> 'voided' AND r.is_current
    AND nullif(r.data ->> 'due_date', '') IS NOT NULL
    AND coalesce(r.data ->> 'status', '') = ANY (SELECT jsonb_array_elements_text(coalesce(pol -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb)))
    AND ((r.data ->> 'due_date')::date - public.cal_today()) = ANY (SELECT (jsonb_array_elements_text(coalesce(pol -> 'warn_days', '[3,1]'::jsonb)))::integer)
         OR (r.data ->> 'due_date')::date < public.cal_today())
    AND NOT EXISTS (SELECT 1 FROM public.notifications nt
      WHERE nt.user_id = coalesce(r.ball_in_court_user_id, r.created_by) AND nt.kind = 'tech_query_sla'
        AND nt.link = '/registers/tech_queries#sla-' || r.id::text || '-' || (r.data ->> 'due_date') || '-' || ((r.data ->> 'due_date')::date - public.cal_today())::text);
  GET DIAGNOSTICS k = ROW_COUNT; n := k;
  RETURN n;
END $$;

GRANT SELECT ON public.register_records, public.settings, public.users TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['tech_queries_policy()', 'tech_query_sla_state(uuid)', 'tech_query_task_blocked(uuid,text)', 'tech_queries_sla_scan()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION tech_query_sla_state(uuid), tech_query_task_blocked(uuid, text) TO pmis_app;
    REVOKE ALL ON FUNCTION tech_queries_policy(), tech_queries_sla_scan() FROM pmis_app;
  END IF;
END $$;

-- Settings UI exposure + hourly tick wiring (completeness): the policy above is edited through
-- GET/PUT /settings/tech-queries-policy (doors below, admin.settings, reason, If-Match, audit),
-- and tech_queries_sla_scan() is called by the hourly notif_policy_tick (patched in place, the
-- 1570 pattern). The scan itself stays off unless tech_queries.policy.enabled is true; in-app only.
CREATE OR REPLACE FUNCTION tech_queries_policy_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; v jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'tech queries policy: System Admin or a delegation covering admin.settings required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'tech_queries.policy';
  v := coalesce(s.value, '{}'::jsonb);
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'review_sla_days', coalesce((v ->> 'review_sla_days')::integer, 14),
    'warn_days', coalesce(v -> 'warn_days', '[3,1]'::jsonb),
    'block_linked_task', coalesce((v ->> 'block_linked_task')::boolean, true),
    'expiry_lead_days', coalesce(v -> 'expiry_lead_days', '[14,7,3,1]'::jsonb),
    'open_statuses', coalesce(v -> 'open_statuses', '["Open","Submitted","Rejected"]'::jsonb),
    'version', coalesce((v ->> 'version')::integer, 0))
    || CASE WHEN s.key IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_at', s.updated_at) END
    || CASE WHEN s.updated_by IS NULL THEN '{}'::jsonb ELSE jsonb_build_object('updated_by', public.wfe_user_ref(s.updated_by)) END;
END $$;

CREATE OR REPLACE FUNCTION admin_set_tech_queries_policy(p_body jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; errs jsonb := '[]'::jsonb; k text; x jsonb; i integer; before jsonb; after jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.tech_queries_policy_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.') || '[]'::jsonb));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_body) LOOP
    x := p_body -> k;
    IF k IN ('enabled', 'block_linked_task') THEN
      IF jsonb_typeof(x) <> 'boolean' THEN errs := errs || public.reg_err_item('/' || k, 'invalid', 'true or false.'); END IF;
    ELSIF k = 'review_sla_days' THEN
      IF jsonb_typeof(x) <> 'number' OR (x #>> '{}') !~ '^[0-9]+$' OR (x #>> '{}')::integer NOT BETWEEN 1 AND 90 THEN
        errs := errs || public.reg_err_item('/review_sla_days', 'invalid', 'A whole number from 1 to 90.'); END IF;
    ELSIF k IN ('warn_days', 'expiry_lead_days') THEN
      IF jsonb_typeof(x) <> 'array' OR jsonb_array_length(x) NOT BETWEEN 1 AND 6 THEN
        errs := errs || public.reg_err_item('/' || k, 'invalid', '1 to 6 whole numbers from 0 to 90.');
      ELSE
        FOR i IN 0 .. jsonb_array_length(x) - 1 LOOP
          IF jsonb_typeof(x -> i) <> 'number' OR ((x -> i) #>> '{}') !~ '^[0-9]+$' OR ((x -> i) #>> '{}')::integer > 90 THEN
            errs := errs || public.reg_err_item('/' || k || '/' || i, 'invalid', 'A whole number from 0 to 90.'); END IF;
        END LOOP;
      END IF;
    ELSIF k = 'open_statuses' THEN
      IF jsonb_typeof(x) <> 'array' OR jsonb_array_length(x) NOT BETWEEN 1 AND 10 THEN
        errs := errs || public.reg_err_item('/open_statuses', 'invalid', '1 to 10 status names.');
      ELSE
        FOR i IN 0 .. jsonb_array_length(x) - 1 LOOP
          IF jsonb_typeof(x -> i) <> 'string' OR length(btrim(x ->> i)) NOT BETWEEN 1 AND 40 THEN
            errs := errs || public.reg_err_item('/open_statuses/' || i, 'invalid', 'A status name of 1 to 40 characters.'); END IF;
        END LOOP;
      END IF;
    ELSE
      errs := errs || public.reg_err_item('/' || k, 'unknown_key', 'Unknown key.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  before := cur - 'updated_at' - 'updated_by';
  after := (cur - 'updated_at' - 'updated_by') || p_body || jsonb_build_object('version', (cur ->> 'version')::integer + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('tech_queries.policy', after, 'Technical Queries & Submittals policy (8104): review SLA clock, warnings, linked-task blocking and expiry lead days. Off by default.', public.app_actor(), clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('tech_queries_policy_update', 'setting', 'tech_queries.policy', before, after, btrim(p_reason));
  RETURN public.tech_queries_policy_json();
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['tech_queries_policy_json()', 'admin_set_tech_queries_policy(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Hourly tick: the notification policy tick calls the SLA scan (in-app only; the scan returns 0
-- while tech_queries.policy.enabled is false, which is the seeded default).
DO $$
DECLARE def text; anchor text := E'  -- a level nobody can act on:';
BEGIN
  def := pg_get_functiondef('public.notif_policy_tick(timestamptz)'::regprocedure);
  IF position('tech_queries_sla_scan' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_policy_tick: the no_holder anchor (0529) was not found'; END IF;
    EXECUTE replace(def, anchor, E'  IF enabled THEN PERFORM public.tech_queries_sla_scan(); END IF;\n' || anchor);
  END IF;
END $$;
