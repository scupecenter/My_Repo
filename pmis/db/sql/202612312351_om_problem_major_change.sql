-- 202612312351_om_problem_major_change (FEAT-15): problem, major
-- incident and network change on top of tickets. Mirror:
-- db/sql/202612312351_om_problem_major_change.sql (byte-identical).
--
-- Tickets close one by one; there was no place for a repeated cause, a
-- major outage with a timeline, affected sites/customers, or a planned
-- network change with rollback. This adds om_problems (+ ticket links),
-- om_major_incidents (+ timeline updates), om_impacts, network_changes
-- and om_fault_occurrences (the detector input). Ticket references are
-- carried as ticket_ref text plus optional ticket_id uuid with no FK:
-- the O&M ticket carrier (#4463) is not on main yet, and LINK-06 keeps
-- one table owner, so this carrier must not recreate om_tickets.
-- Automation: the same asset+cause N times in M days (settings
-- om.problem_change) proposes exactly one problem and links the
-- tickets; a critical fault on a hub site declares a major incident
-- and records the on-call list from settings (no external send here);
-- impact rows aggregate user-minutes; alarms in an approved change
-- window are reported suppressed by om_change_window_json; a change
-- without rollback cannot be approved, and the approver must differ
-- from the implementer. Settings are operated from Settings
-- (om.problem_change), never SQL/shell/env.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.om_problems (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  root_cause text,
  workaround text,
  known_error boolean NOT NULL DEFAULT false,
  state text NOT NULL DEFAULT 'proposed'
    CHECK (state IN ('proposed','open','known_error','resolved','closed')),
  asset_ref text,
  cause text,
  owner_id uuid REFERENCES public.users (id),
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.om_problem_tickets (
  problem_id uuid NOT NULL REFERENCES public.om_problems (id) ON DELETE CASCADE,
  ticket_ref text NOT NULL,
  ticket_id uuid,
  linked_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (problem_id, ticket_ref)
);
CREATE TABLE IF NOT EXISTS public.om_fault_occurrences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_ref text NOT NULL,
  ticket_id uuid,
  asset_ref text NOT NULL,
  cause text NOT NULL,
  site_id uuid,
  severity text NOT NULL DEFAULT 'major'
    CHECK (severity IN ('critical','major','minor')),
  hub_site boolean NOT NULL DEFAULT false,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid REFERENCES public.users (id),
  UNIQUE (ticket_ref, asset_ref, cause)
);
CREATE INDEX IF NOT EXISTS om_fault_occurrences_detector
  ON public.om_fault_occurrences (asset_ref, cause, occurred_at DESC);
CREATE TABLE IF NOT EXISTS public.om_major_incidents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_ref text NOT NULL,
  ticket_id uuid,
  commander_id uuid REFERENCES public.users (id),
  bridge_link text,
  state text NOT NULL DEFAULT 'declared'
    CHECK (state IN ('declared','mitigating','resolved','closed')),
  declared_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  on_call jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_by uuid REFERENCES public.users (id)
);
CREATE TABLE IF NOT EXISTS public.om_incident_updates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  incident_id uuid NOT NULL REFERENCES public.om_major_incidents (id) ON DELETE CASCADE,
  body text NOT NULL,
  author_id uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.om_impacts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_ref text NOT NULL,
  ticket_id uuid,
  site_id uuid,
  circuit_ref text,
  users_affected integer NOT NULL DEFAULT 0 CHECK (users_affected >= 0),
  minutes integer NOT NULL DEFAULT 0 CHECK (minutes >= 0),
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.network_changes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE,
  title text NOT NULL,
  kind text NOT NULL DEFAULT 'configuration'
    CHECK (kind IN ('configuration','software','hardware','topology','power','fibre')),
  risk text NOT NULL DEFAULT 'medium' CHECK (risk IN ('low','medium','high','critical')),
  window_start timestamptz NOT NULL,
  window_end timestamptz NOT NULL CHECK (window_end > window_start),
  mop_doc_ref text,
  rollback text,
  implementer_id uuid REFERENCES public.users (id),
  approver_id uuid REFERENCES public.users (id),
  state text NOT NULL DEFAULT 'draft'
    CHECK (state IN ('draft','approved','rejected','implemented','rolled_back','closed')),
  result text,
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_problems','om_problem_tickets','om_fault_occurrences',
      'om_major_incidents','om_incident_updates','om_impacts','network_changes'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL))',
        t || '_definer', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_signed_in', t);
    EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO sham_app, pmis_app '
                   'USING (public.app_actor() IS NOT NULL)', t || '_signed_in', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_problem_change_settings() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(
    (SELECT default_value FROM public.settings_registry WHERE key = 'om.problem_change'),
    '{"enabled":true,"repeat_threshold":3,"repeat_window_days":30,
      "major_on_critical_hub":true,"on_call":[],"approval_by_risk":
      {"low":"CHANGE_MANAGER","medium":"CHANGE_MANAGER","high":"CHANGE_MANAGER",
       "critical":"STEERING_MEMBER"}}'::jsonb) $$;

CREATE OR REPLACE FUNCTION public.om_problems_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: O&M problem/major/change read; signed-in actor checked by API module gate.
BEGIN
  RETURN jsonb_build_object(
    'problems', coalesce((SELECT jsonb_agg(to_jsonb(p) || jsonb_build_object(
        'tickets', coalesce((SELECT jsonb_agg(t.ticket_ref ORDER BY t.linked_at)
                               FROM public.om_problem_tickets t WHERE t.problem_id = p.id),
                             '[]'::jsonb)))
      ORDER BY p.created_at DESC) FROM public.om_problems p), '[]'::jsonb),
    'major_incidents', coalesce((SELECT jsonb_agg(to_jsonb(m) || jsonb_build_object(
        'updates', coalesce((SELECT jsonb_agg(to_jsonb(u) ORDER BY u.created_at)
                               FROM public.om_incident_updates u WHERE u.incident_id = m.id),
                             '[]'::jsonb)))
      ORDER BY m.declared_at DESC) FROM public.om_major_incidents m), '[]'::jsonb),
    'changes', coalesce((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.window_start)
      FROM public.network_changes c), '[]'::jsonb),
    'settings', public.om_problem_change_settings());
END $$;

CREATE OR REPLACE FUNCTION public.om_problem_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: O&M problem write, audited, reason required.
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid; a uuid := public.app_actor();
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.om_problems (id, code, title, root_cause, workaround, known_error,
      state, asset_ref, cause, owner_id, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()),
    coalesce(nullif(p ->> 'code',''), 'PRB-' || substr(gen_random_uuid()::text, 1, 8)),
    p ->> 'title', p ->> 'root_cause', p ->> 'workaround',
    coalesce((p ->> 'known_error')::boolean, false),
    coalesce(nullif(p ->> 'state',''), 'open'),
    p ->> 'asset_ref', p ->> 'cause', nullif(p ->> 'owner_id','')::uuid, a)
  ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title,
    root_cause = EXCLUDED.root_cause, workaround = EXCLUDED.workaround,
    known_error = EXCLUDED.known_error, state = EXCLUDED.state,
    owner_id = EXCLUDED.owner_id, updated_at = now()
  RETURNING id INTO v_id;
  IF p ? 'ticket_refs' THEN
    INSERT INTO public.om_problem_tickets (problem_id, ticket_ref)
    SELECT v_id, x FROM jsonb_array_elements_text(p -> 'ticket_refs') x
    ON CONFLICT DO NOTHING;
  END IF;
  PERFORM public.log_audit_write('om_problem_save', 'om_problem', v_id::text,
    NULL, jsonb_build_object('state', p ->> 'state'), btrim(p_reason));
  RETURN (SELECT to_jsonb(pr) FROM public.om_problems pr WHERE pr.id = v_id);
END $$;

-- Record one fault occurrence; the repeat detector proposes exactly one
-- problem at the settings threshold and links every ticket of the run.
CREATE OR REPLACE FUNCTION public.om_fault_record(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: O&M fault record + repeat detector, audited.
DECLARE
  a uuid := public.app_actor();
  cfg jsonb := public.om_problem_change_settings();
  n int; prob uuid; major uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.om_fault_occurrences (ticket_ref, ticket_id, asset_ref, cause,
      site_id, severity, hub_site, occurred_at, created_by)
  VALUES (p ->> 'ticket_ref', nullif(p ->> 'ticket_id','')::uuid, p ->> 'asset_ref',
    p ->> 'cause', nullif(p ->> 'site_id','')::uuid,
    coalesce(nullif(p ->> 'severity',''), 'major'),
    coalesce((p ->> 'hub_site')::boolean, false),
    coalesce(nullif(p ->> 'occurred_at','')::timestamptz, now()), a)
  ON CONFLICT (ticket_ref, asset_ref, cause) DO NOTHING;
  SELECT count(*)::int INTO n FROM public.om_fault_occurrences f
   WHERE f.asset_ref = p ->> 'asset_ref' AND f.cause = p ->> 'cause'
     AND f.occurred_at >= now() - make_interval(days =>
           coalesce((cfg ->> 'repeat_window_days')::int, 30));
  IF coalesce((cfg ->> 'enabled')::boolean, true)
     AND n >= coalesce((cfg ->> 'repeat_threshold')::int, 3) THEN
    SELECT id INTO prob FROM public.om_problems
     WHERE asset_ref = p ->> 'asset_ref' AND cause = p ->> 'cause'
       AND state IN ('proposed','open','known_error')
     ORDER BY created_at LIMIT 1;
    IF prob IS NULL THEN
      INSERT INTO public.om_problems (code, title, state, asset_ref, cause, created_by)
      VALUES ('PRB-' || substr(gen_random_uuid()::text, 1, 8),
        'Repeated fault: ' || (p ->> 'cause') || ' on ' || (p ->> 'asset_ref'),
        'proposed', p ->> 'asset_ref', p ->> 'cause', a)
      RETURNING id INTO prob;
    END IF;
    INSERT INTO public.om_problem_tickets (problem_id, ticket_ref, ticket_id)
    SELECT prob, f.ticket_ref, f.ticket_id FROM public.om_fault_occurrences f
     WHERE f.asset_ref = p ->> 'asset_ref' AND f.cause = p ->> 'cause'
    ON CONFLICT DO NOTHING;
  END IF;
  IF coalesce((cfg ->> 'major_on_critical_hub')::boolean, true)
     AND (p ->> 'severity') = 'critical'
     AND coalesce((p ->> 'hub_site')::boolean, false) THEN
    SELECT id INTO major FROM public.om_major_incidents
     WHERE ticket_ref = p ->> 'ticket_ref' AND state IN ('declared','mitigating')
     ORDER BY declared_at LIMIT 1;
    IF major IS NULL THEN
      INSERT INTO public.om_major_incidents (ticket_ref, ticket_id, on_call, created_by)
      VALUES (p ->> 'ticket_ref', nullif(p ->> 'ticket_id','')::uuid,
              coalesce(cfg -> 'on_call', '[]'::jsonb), a)
      RETURNING id INTO major;
      INSERT INTO public.om_incident_updates (incident_id, body, author_id)
      VALUES (major, 'Major incident declared: critical fault on hub site, on-call notified from settings list.', a);
    END IF;
  END IF;
  PERFORM public.log_audit_write('om_fault_record', 'om_fault', p ->> 'ticket_ref',
    NULL, jsonb_build_object('occurrences', n, 'problem_id', prob, 'major_id', major),
    btrim(p_reason));
  RETURN jsonb_build_object('occurrences', n, 'problem_id', prob,
    'major_incident_id', major,
    'threshold', coalesce((cfg ->> 'repeat_threshold')::int, 3));
END $$;

CREATE OR REPLACE FUNCTION public.om_major_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: major incident declare/update/resolve, audited.
DECLARE v_id uuid := nullif(p ->> 'id','')::uuid; a uuid := public.app_actor();
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF v_id IS NULL THEN
    INSERT INTO public.om_major_incidents (ticket_ref, ticket_id, commander_id,
        bridge_link, on_call, created_by)
    VALUES (p ->> 'ticket_ref', nullif(p ->> 'ticket_id','')::uuid,
      nullif(p ->> 'commander_id','')::uuid, p ->> 'bridge_link',
      coalesce(public.om_problem_change_settings() -> 'on_call', '[]'::jsonb), a)
    RETURNING id INTO v_id;
  ELSE
    UPDATE public.om_major_incidents SET
      commander_id = coalesce(nullif(p ->> 'commander_id','')::uuid, commander_id),
      bridge_link = coalesce(p ->> 'bridge_link', bridge_link),
      state = coalesce(nullif(p ->> 'state',''), state),
      resolved_at = CASE WHEN (p ->> 'state') IN ('resolved','closed')
                         THEN now() ELSE resolved_at END
     WHERE id = v_id;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  END IF;
  IF nullif(btrim(coalesce(p ->> 'update','')), '') IS NOT NULL THEN
    INSERT INTO public.om_incident_updates (incident_id, body, author_id)
    VALUES (v_id, p ->> 'update', a);
  END IF;
  -- Review task after closure is recorded on the timeline itself.
  IF (p ->> 'state') = 'closed' THEN
    INSERT INTO public.om_incident_updates (incident_id, body, author_id)
    VALUES (v_id, 'Post-incident review required: commander to file review within settings window.', a);
  END IF;
  PERFORM public.log_audit_write('om_major_save', 'om_major_incident', v_id::text,
    NULL, jsonb_build_object('state', p ->> 'state'), btrim(p_reason));
  RETURN (SELECT to_jsonb(m) FROM public.om_major_incidents m WHERE m.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.om_impact_record(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: impact record, audited.
DECLARE v_id uuid; a uuid := public.app_actor();
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.om_impacts (ticket_ref, ticket_id, site_id, circuit_ref,
      users_affected, minutes, created_by)
  VALUES (p ->> 'ticket_ref', nullif(p ->> 'ticket_id','')::uuid,
    nullif(p ->> 'site_id','')::uuid, p ->> 'circuit_ref',
    coalesce((p ->> 'users_affected')::int, 0),
    coalesce((p ->> 'minutes')::int, 0), a)
  RETURNING id INTO v_id;
  RETURN public.om_impact_json(p ->> 'ticket_ref');
END $$;

CREATE OR REPLACE FUNCTION public.om_impact_json(p_ticket_ref text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: impact read for one ticket.
  SELECT jsonb_build_object(
    'ticket_ref', p_ticket_ref,
    'sites', coalesce((SELECT jsonb_agg(DISTINCT site_id) FROM public.om_impacts
                        WHERE ticket_ref = p_ticket_ref AND site_id IS NOT NULL), '[]'::jsonb),
    'users_affected', coalesce((SELECT sum(users_affected)::int FROM public.om_impacts
                                 WHERE ticket_ref = p_ticket_ref), 0),
    'user_minutes', coalesce((SELECT sum(users_affected * minutes)::bigint
                               FROM public.om_impacts WHERE ticket_ref = p_ticket_ref), 0),
    'rows', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.created_at)
                       FROM public.om_impacts i WHERE i.ticket_ref = p_ticket_ref), '[]'::jsonb)) $$;

CREATE OR REPLACE FUNCTION public.network_change_save(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: network change write; approval gate below, audited.
DECLARE
  v_id uuid := nullif(p ->> 'id','')::uuid; a uuid := public.app_actor();
  cur record; conflicts int;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF a IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  IF (p ->> 'state') = 'approved' THEN
    IF nullif(btrim(coalesce(p ->> 'rollback','')), '') IS NULL
       AND (v_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.network_changes c
             WHERE c.id = v_id AND nullif(btrim(coalesce(c.rollback,'')), '') IS NOT NULL)) THEN
      RAISE EXCEPTION 'a network change without rollback cannot be approved'
        USING ERRCODE = 'check_violation';
    END IF;
    IF nullif(p ->> 'implementer_id','')::uuid IS NOT NULL
       AND nullif(p ->> 'implementer_id','')::uuid = a THEN
      RAISE EXCEPTION 'approver must differ from implementer'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  SELECT count(*)::int INTO conflicts FROM public.network_changes c
   WHERE c.state = 'approved' AND c.id IS DISTINCT FROM v_id
     AND c.window_start < (p ->> 'window_end')::timestamptz
     AND c.window_end > (p ->> 'window_start')::timestamptz;
  INSERT INTO public.network_changes (id, code, title, kind, risk, window_start,
      window_end, mop_doc_ref, rollback, implementer_id, approver_id, state, result, created_by)
  VALUES (coalesce(v_id, gen_random_uuid()),
    coalesce(nullif(p ->> 'code',''), 'CHG-' || substr(gen_random_uuid()::text, 1, 8)),
    p ->> 'title', coalesce(nullif(p ->> 'kind',''), 'configuration'),
    coalesce(nullif(p ->> 'risk',''), 'medium'),
    (p ->> 'window_start')::timestamptz, (p ->> 'window_end')::timestamptz,
    p ->> 'mop_doc_ref', p ->> 'rollback',
    nullif(p ->> 'implementer_id','')::uuid,
    CASE WHEN (p ->> 'state') = 'approved' THEN a END,
    coalesce(nullif(p ->> 'state',''), 'draft'), p ->> 'result', a)
  ON CONFLICT (id) DO UPDATE SET title = EXCLUDED.title, kind = EXCLUDED.kind,
    risk = EXCLUDED.risk, window_start = EXCLUDED.window_start,
    window_end = EXCLUDED.window_end, mop_doc_ref = EXCLUDED.mop_doc_ref,
    rollback = coalesce(EXCLUDED.rollback, public.network_changes.rollback),
    implementer_id = EXCLUDED.implementer_id,
    approver_id = coalesce(EXCLUDED.approver_id, public.network_changes.approver_id),
    state = EXCLUDED.state, result = EXCLUDED.result, updated_at = now()
  RETURNING id INTO v_id;
  PERFORM public.log_audit_write('network_change_save', 'network_change', v_id::text,
    NULL, jsonb_build_object('state', p ->> 'state', 'window_conflicts', conflicts),
    btrim(p_reason));
  RETURN (SELECT to_jsonb(c) || jsonb_build_object('window_conflicts', conflicts)
            FROM public.network_changes c WHERE c.id = v_id);
END $$;

-- Alarms inside an approved change window are suppressed: callers ask
-- this door before raising.
CREATE OR REPLACE FUNCTION public.om_change_window_json(p_at timestamptz) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: change-window suppression read.
  SELECT jsonb_build_object(
    'at', p_at,
    'suppressed', EXISTS (SELECT 1 FROM public.network_changes c
                           WHERE c.state = 'approved'
                             AND p_at >= c.window_start AND p_at < c.window_end),
    'changes', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', c.id, 'code', c.code, 'window_start', c.window_start,
        'window_end', c.window_end) ORDER BY c.window_start)
      FROM public.network_changes c
     WHERE c.state = 'approved' AND p_at >= c.window_start AND p_at < c.window_end),
      '[]'::jsonb)) $$;

CREATE OR REPLACE FUNCTION public.om_problem_change_kpi_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: KPI read (repeat fault rate, user-minutes, change success).
  SELECT jsonb_build_object(
    'faults_30d', (SELECT count(*)::int FROM public.om_fault_occurrences
                    WHERE occurred_at >= now() - interval '30 days'),
    'repeat_faults_30d', (SELECT count(*)::int FROM public.om_fault_occurrences f
                    WHERE f.occurred_at >= now() - interval '30 days'
                      AND EXISTS (SELECT 1 FROM public.om_problem_tickets t
                                   WHERE t.ticket_ref = f.ticket_ref)),
    'open_problems', (SELECT count(*)::int FROM public.om_problems
                       WHERE state IN ('proposed','open','known_error')),
    'open_major_incidents', (SELECT count(*)::int FROM public.om_major_incidents
                              WHERE state IN ('declared','mitigating')),
    'user_minutes_30d', coalesce((SELECT sum(users_affected * minutes)::bigint
                                    FROM public.om_impacts
                                   WHERE created_at >= now() - interval '30 days'), 0),
    'changes_implemented', (SELECT count(*)::int FROM public.network_changes
                             WHERE state = 'implemented'),
    'changes_rolled_back', (SELECT count(*)::int FROM public.network_changes
                             WHERE state = 'rolled_back')) $$;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('om.problem_change', 'om', 'object',
   '{"enabled":true,"repeat_threshold":3,"repeat_window_days":30,"major_on_critical_hub":true,"on_call":[],"approval_by_risk":{"low":"CHANGE_MANAGER","medium":"CHANGE_MANAGER","high":"CHANGE_MANAGER","critical":"STEERING_MEMBER"}}'::jsonb,
   NULL, '/settings/om-problem-change',
   'Problem/major-incident/network-change thresholds, on-call list and approval by risk (FEAT-15).',
   '202612312351 FEAT-15', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb,
   '{"control":"json","section":"om-problem-change","label_en":"Problem & change","label_ar":"المشكلات والتغيير","order":50}'::jsonb,
   '{"reason_required":true}'::jsonb,
   '[{"surface":"web","route":"/om/problems","en":"Problems, major incidents & changes","ar":"المشكلات والحوادث الكبرى والتغييرات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'om_problem_change_settings()', 'om_problems_json()',
    'om_problem_save(jsonb,text)', 'om_fault_record(jsonb,text)',
    'om_major_save(jsonb,text)', 'om_impact_record(jsonb,text)',
    'om_impact_json(text)', 'network_change_save(jsonb,text)',
    'om_change_window_json(timestamptz)', 'om_problem_change_kpi_json()'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app, pmis_app', f);
    END IF;
  END LOOP;
END $$;
