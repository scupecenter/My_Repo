-- 11721_pmo_predictive_control_tower: predictive early warning + explainable
-- health settings and the control-tower exception register (owner,
-- acknowledgement, escalation, SLA). Exposure trend / aggregation stay the
-- 9794 doors; this adds no second risk store. Off by default.
-- Mirror: prisma migration (byte-identical). RESET: exceptions DELETE; setting KEEP.
CREATE TABLE IF NOT EXISTS public.pmo_control_tower_exceptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_key text NOT NULL UNIQUE CHECK (char_length(btrim(subject_key)) BETWEEN 1 AND 120),
  title_en text NOT NULL CHECK (char_length(btrim(title_en)) BETWEEN 1 AND 200),
  title_ar text CHECK (title_ar IS NULL OR char_length(title_ar) <= 200),
  owner text CHECK (owner IS NULL OR char_length(owner) <= 200),
  severity text NOT NULL DEFAULT 'medium' CHECK (severity IN ('low','medium','high','critical')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','acknowledged','escalated','resolved')),
  project_id uuid, sla_due_at timestamptz, acknowledged_at timestamptz, acknowledged_by uuid REFERENCES public.users (id),
  escalation_level integer NOT NULL DEFAULT 0 CHECK (escalation_level BETWEEN 0 AND 10),
  resolved_at timestamptz, created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.settings (key, value, description, updated_by, updated_at) VALUES
 ('pmo.predictive_control', '{"enabled":false,"forecast_weeks":4,"warn_slope_pct":5,"critical_slope_pct":15,"health_weights":{"spi":30,"risk_exposure":25,"overdue_responses":20,"exceptions":15,"freshness":10},"control_tower":{"ack_sla_hours":24,"escalation_sla_hours":72,"max_escalation_level":3,"notify_channels":["in_app","email"]}}'::jsonb,
  'Predictive warning, health index and control tower (migration 11721). Off by default.', NULL, now())
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.pmo_predictive_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s record; d jsonb := '{"enabled":false,"forecast_weeks":4,"warn_slope_pct":5,"critical_slope_pct":15,"health_weights":{"spi":30,"risk_exposure":25,"overdue_responses":20,"exceptions":15,"freshness":10},"control_tower":{"ack_sla_hours":24,"escalation_sla_hours":72,"max_escalation_level":3,"notify_channels":["in_app","email"]}}'::jsonb;
BEGIN
  SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = 'pmo.predictive_control';
  RETURN jsonb_build_object('settings', d || coalesce(s.value,'{}'::jsonb),
    'version', CASE WHEN s.updated_by IS NULL THEN 0 ELSE floor(extract(epoch FROM s.updated_at))::int END,
    'updated_at', CASE WHEN s.updated_by IS NULL THEN NULL ELSE s.updated_at END, 'updated_by', s.updated_by);
END $$;
CREATE OR REPLACE FUNCTION public.admin_save_pmo_predictive_settings(p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key,value,description,updated_at) VALUES ('pmo.predictive_control','{}'::jsonb,'Predictive control (11721). Off by default.',now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.predictive_control' FOR UPDATE;
  cur := public.pmo_predictive_settings_json(); v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_value -> 'enabled') IS DISTINCT FROM 'boolean' OR (p_value ->> 'forecast_weeks')::numeric NOT BETWEEN 1 AND 26 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/','out_of_range','Predictive settings are out of range.')));
  END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.predictive_control';
  PERFORM public.log_audit_write('pmo_predictive_settings_update','setting','pmo.predictive_control',cur -> 'settings',p_value,btrim(p_reason));
  RETURN public.pmo_predictive_settings_json();
END $$;
-- Scoped read: p_scope is the caller's risks VIEW regions (NULL = every
-- region, [] = none). An exception tied to a site/project is visible only
-- when that site (or a site of that project) lies in scope; a portfolio-level
-- exception (project_id NULL) or one pointing nowhere is visible only to an
-- all-regions caller or a GLOBAL admin.settings editor: the same test the
-- save/act door applies (calc_require_admin('admin.settings', true) refuses
-- a region-restricted delegation), so a one-region settings delegate reads
-- no wider than their risks regions. Project
-- isolation (9432), when on, narrows further by membership for everyone.
-- plpgsql, not sql: the 9432 isolation helpers are created after 11721 in
-- lexicographic migration order, so the body must bind at call time.
CREATE OR REPLACE FUNCTION public.pmo_control_tower_json(p_scope integer[]) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs integer[]; eff integer[];
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- The passed scope is intersected with the actor's CURRENT risks VIEW
  -- regions (a caller can only narrow); a global admin.settings editor
  -- keeps the passed scope, as the save/act door test below. An actor
  -- with no risks regions gets an empty site scope, never a wider one.
  IF public.app_actor_is_admin('admin.settings', 'edit')
     AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL THEN
    eff := p_scope;
  ELSE
    regs := public.wf_actor_regions('risks', 'view'::"PermissionAction");
    IF p_scope IS NULL THEN eff := regs;
    ELSIF regs IS NULL THEN eff := p_scope;
    ELSE eff := (SELECT coalesce(array_agg(DISTINCT x ORDER BY x), ARRAY[]::integer[])
                   FROM unnest(p_scope) x WHERE x = ANY (regs));
    END IF;
  END IF;
  RETURN (SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.created_at), '[]'::jsonb)
  FROM public.pmo_control_tower_exceptions e
  WHERE (NOT public.app_project_isolation_on()
         OR public.app_project_visible(e.project_id)
         OR public.app_site_project_visible(e.project_id))
    AND ((public.app_actor_is_admin('admin.settings', 'edit')
          AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL)
         OR eff IS NULL
         OR EXISTS (SELECT 1 FROM public.sites s
                     WHERE (s.id = e.project_id OR s.project_id = e.project_id)
                       AND s.region_id = ANY (eff))));
END $$;
CREATE OR REPLACE FUNCTION public.pmo_control_tower_save(p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_control_tower_exceptions;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  IF p IS NULL OR jsonb_typeof(p) <> 'object'
     OR char_length(btrim(coalesce(p ->> 'subject_key', ''))) NOT BETWEEN 1 AND 120
     OR char_length(btrim(coalesce(p ->> 'title_en', ''))) NOT BETWEEN 1 AND 200
     OR coalesce(p ->> 'severity', 'medium') NOT IN ('low', 'medium', 'high', 'critical')
     OR (p ? 'project_id' AND p -> 'project_id' IS DISTINCT FROM 'null'::jsonb
         AND coalesce(p ->> 'project_id', '') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/exception', 'invalid',
        'subject_key (1-120), title_en (1-200), a known severity and a uuid project_id are required.')));
  END IF;
  INSERT INTO public.pmo_control_tower_exceptions (subject_key,title_en,title_ar,owner,severity,project_id,sla_due_at,created_by)
  VALUES (p->>'subject_key',p->>'title_en',p->>'title_ar',p->>'owner',coalesce(p->>'severity','medium'),(p->>'project_id')::uuid,(p->>'sla_due_at')::timestamptz,public.app_actor())
  ON CONFLICT (subject_key) DO UPDATE SET title_en=EXCLUDED.title_en,title_ar=EXCLUDED.title_ar,owner=EXCLUDED.owner,severity=EXCLUDED.severity,
    project_id=EXCLUDED.project_id,sla_due_at=EXCLUDED.sla_due_at,updated_at=now()
  RETURNING * INTO r;
  PERFORM public.log_audit_write('pmo_control_tower_save','pmo_control_tower',r.subject_key,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;
CREATE OR REPLACE FUNCTION public.pmo_control_tower_act(p_id uuid, p_action text, p jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.pmo_control_tower_exceptions; max_level integer;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true); PERFORM public.calc_require_reason(p ->> 'reason');
  IF p_id IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/id', 'required', 'The exception id is required.')));
  END IF;
  -- The stored control_tower.max_escalation_level (0-10, default 3) is the
  -- cap, enforced atomically in the escalate UPDATE below: at the cap the
  -- update matches no row and the action refuses, whatever any caller-side
  -- pre-check believed.
  max_level := least(greatest(coalesce(
    CASE WHEN (public.pmo_predictive_settings_json() -> 'settings' -> 'control_tower' ->> 'max_escalation_level') ~ '^[0-9]+$'
         THEN (public.pmo_predictive_settings_json() -> 'settings' -> 'control_tower' ->> 'max_escalation_level')::int END, 3), 0), 10);
  IF p_action = 'acknowledge' THEN
    UPDATE public.pmo_control_tower_exceptions SET status='acknowledged',acknowledged_at=now(),acknowledged_by=public.app_actor(),updated_at=now()
     WHERE id=p_id AND status='open' RETURNING * INTO r;
  ELSIF p_action = 'escalate' THEN
    UPDATE public.pmo_control_tower_exceptions SET status='escalated',escalation_level=escalation_level+1,updated_at=now()
     WHERE id=p_id AND status IN ('open','acknowledged','escalated')
       AND escalation_level < max_level RETURNING * INTO r;
    IF r.id IS NULL AND EXISTS (SELECT 1 FROM public.pmo_control_tower_exceptions
                                 WHERE id = p_id AND status IN ('open','acknowledged','escalated')
                                   AND escalation_level >= max_level) THEN
      PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail',
        'Escalation is already at the stored max_escalation_level (' || max_level || '); it never exceeds the stored cap.'));
    END IF;
  ELSIF p_action = 'resolve' THEN
    UPDATE public.pmo_control_tower_exceptions SET status='resolved',resolved_at=now(),updated_at=now()
     WHERE id=p_id AND status <> 'resolved' RETURNING * INTO r;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/action','invalid','acknowledge, escalate or resolve.')));
  END IF;
  IF r.id IS NULL THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail','Exception is not in a state for this action.')); END IF;
  PERFORM public.log_audit_write('pmo_control_tower_' || p_action,'pmo_control_tower',r.subject_key,NULL,to_jsonb(r),btrim(p->>'reason'));
  RETURN to_jsonb(r);
END $$;
-- sites.project_id is owned by 2640/9643, which sort after 11721 in
-- lexicographic migration order, so on a fresh database the column does not
-- exist yet when the read policy below binds s.project_id. Add it exactly as
-- 2640 does (nullable uuid); 2640 still adds the FK and index, 9643's
-- ADD COLUMN IF NOT EXISTS then no-ops.
ALTER TABLE public.sites ADD COLUMN IF NOT EXISTS project_id uuid;
DO $$
DECLARE f text;
BEGIN
  EXECUTE 'ALTER TABLE public.pmo_control_tower_exceptions ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.pmo_control_tower_exceptions FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS pmo_control_tower_exceptions_definer ON public.pmo_control_tower_exceptions';
  -- Region/actor-scoped policies (never USING (true)): read inside the
  -- actor's current risks VIEW regions (or as a global admin.settings
  -- editor, the save/act door test); write only as that global editor.
  EXECUTE 'DROP POLICY IF EXISTS pmo_control_tower_exceptions_read ON public.pmo_control_tower_exceptions';
  EXECUTE $pol$CREATE POLICY pmo_control_tower_exceptions_read ON public.pmo_control_tower_exceptions FOR SELECT USING (
    public.app_actor() IS NOT NULL AND (
      (public.app_actor_is_admin('admin.settings', 'edit')
       AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL)
      OR public.wf_actor_regions('risks', 'view'::"PermissionAction") IS NULL
      OR EXISTS (SELECT 1 FROM public.sites s
                  WHERE (s.id = pmo_control_tower_exceptions.project_id OR s.project_id = pmo_control_tower_exceptions.project_id)
                    AND s.region_id = ANY (public.wf_actor_regions('risks', 'view'::"PermissionAction")))))$pol$;
  EXECUTE 'DROP POLICY IF EXISTS pmo_control_tower_exceptions_write ON public.pmo_control_tower_exceptions';
  EXECUTE $pol$CREATE POLICY pmo_control_tower_exceptions_write ON public.pmo_control_tower_exceptions FOR INSERT WITH CHECK (
    public.app_actor() IS NOT NULL
    AND public.app_actor_is_admin('admin.settings', 'edit')
    AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL)$pol$;
  EXECUTE 'DROP POLICY IF EXISTS pmo_control_tower_exceptions_update ON public.pmo_control_tower_exceptions';
  EXECUTE $pol$CREATE POLICY pmo_control_tower_exceptions_update ON public.pmo_control_tower_exceptions FOR UPDATE USING (
    public.app_actor() IS NOT NULL
    AND public.app_actor_is_admin('admin.settings', 'edit')
    AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL) WITH CHECK (
    public.app_actor() IS NOT NULL
    AND public.app_actor_is_admin('admin.settings', 'edit')
    AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL)$pol$;
  EXECUTE 'DROP POLICY IF EXISTS pmo_control_tower_exceptions_delete ON public.pmo_control_tower_exceptions';
  EXECUTE $pol$CREATE POLICY pmo_control_tower_exceptions_delete ON public.pmo_control_tower_exceptions FOR DELETE USING (
    public.app_is_seeding()
    OR (public.app_actor() IS NOT NULL
        AND public.app_actor_is_admin('admin.settings', 'edit')
        AND public.app_actor_region_filter('admin.settings', 'edit') IS NULL))$pol$;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_app') THEN
    EXECUTE 'REVOKE ALL ON public.pmo_control_tower_exceptions FROM sham_app, pmis_app';
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app')) THEN
    EXECUTE 'REVOKE ALL ON public.pmo_control_tower_exceptions FROM '
      || (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app'));
  END IF;
  EXECUTE 'ALTER TABLE public.pmo_control_tower_exceptions OWNER TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, DELETE ON public.pmo_control_tower_exceptions TO pmis_reset_owner'; END IF;
  FOREACH f IN ARRAY ARRAY['pmo_predictive_settings_json()','admin_save_pmo_predictive_settings(jsonb,text,integer)',
    'pmo_control_tower_json(integer[])','pmo_control_tower_save(jsonb)','pmo_control_tower_act(uuid,text,jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='pmis_app') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f); END IF;
  END LOOP;
END $$;

-- Data reset coverage (0152): classify pmo_control_tower_exceptions delete/sites (idempotent).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_control_tower_exceptions''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_control_tower_exceptions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; found boolean := false;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('''pmo_control_tower_exceptions''' IN def) > 0 THEN
      found := true;
    ELSIF position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''pmo_control_tower_exceptions'', ' || marker);
      found := true;
    END IF;
  END LOOP;
  IF NOT found THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries delete-order anchor was not found'; END IF;
END $$;
