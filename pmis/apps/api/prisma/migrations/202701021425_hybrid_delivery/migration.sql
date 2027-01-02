-- 202701021425_hybrid_delivery: explicit hybrid/agile/waterfall delivery mode per project scope.
-- Mirror: db/sql/202701021425_hybrid_delivery.sql (byte-identical). Additive only, stacked on 4285.
-- Settings agile.hybrid default off; while off every function answers not_found. The mode, cadence and the
-- gate-to-sprint mapping are settings/data the admin chooses; sprints and gates themselves are not rebuilt.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.agile_delivery_modes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('portfolio', 'programme', 'project', 'team')),
  scope_ref text NOT NULL CHECK (char_length(btrim(scope_ref)) BETWEEN 1 AND 80),
  mode text NOT NULL CHECK (mode IN ('waterfall', 'agile', 'hybrid')),
  cadence text CHECK (cadence IS NULL OR cadence IN ('weekly', 'biweekly', 'monthly', 'quarterly')),
  sprint_length_days integer CHECK (sprint_length_days IS NULL OR sprint_length_days BETWEEN 1 AND 90),
  gate_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  phase_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  gate_sprint_mapping jsonb NOT NULL DEFAULT '[]'::jsonb,
  planning_horizon text CHECK (planning_horizon IS NULL OR planning_horizon IN ('sprint', 'quarter', 'phase', 'project')),
  reporting_cadence text CHECK (reporting_cadence IS NULL OR reporting_cadence IN ('weekly', 'biweekly', 'monthly', 'quarterly')),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id), created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id), updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX agile_delivery_modes_live_idx ON public.agile_delivery_modes (scope_kind, scope_ref) WHERE removed_at IS NULL;

CREATE TABLE public.agile_delivery_mode_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delivery_mode_id uuid NOT NULL REFERENCES public.agile_delivery_modes(id),
  from_mode text, to_mode text NOT NULL,
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  changed_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.agile_delivery_modes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agile_delivery_modes FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.agile_delivery_modes FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.agile_delivery_modes FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.agile_delivery_mode_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.agile_delivery_mode_history FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.agile_delivery_mode_history FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.agile_delivery_mode_history FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('agile.hybrid', '{"enabled": false, "default_mode": "hybrid", "modes": ["waterfall", "agile", "hybrid"], "cadences": ["weekly", "biweekly", "monthly", "quarterly"], "require_gate_review": true, "allow_mode_change": true, "hybrid_gate_sprint_mapping": []}'::jsonb, 'Hybrid/agile/waterfall delivery modes. Off by default; changed only through admin_set_agile_hybrid_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.agile_hybrid_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "default_mode": "hybrid", "modes": ["waterfall", "agile", "hybrid"], "cadences": ["weekly", "biweekly", "monthly", "quarterly"], "require_gate_review": true, "allow_mode_change": true, "hybrid_gate_sprint_mapping": []}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'agile.hybrid';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.agile_hybrid_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.agile_hybrid_settings(),
    'version', public.settings_etag('agile.hybrid'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'agile.hybrid'));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_agile_hybrid_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "default_mode": "hybrid", "modes": ["waterfall", "agile", "hybrid"], "cadences": ["weekly", "biweekly", "monthly", "quarterly"], "require_gate_review": true, "allow_mode_change": true, "hybrid_gate_sprint_mapping": []}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": false, "default_mode": "hybrid", "modes": ["waterfall", "agile", "hybrid"], "cadences": ["weekly", "biweekly", "monthly", "quarterly"], "require_gate_review": true, "allow_mode_change": true, "hybrid_gate_sprint_mapping": []}'::jsonb) || p_body;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('agile.hybrid', '{"enabled": false, "default_mode": "hybrid", "modes": ["waterfall", "agile", "hybrid"], "cadences": ["weekly", "biweekly", "monthly", "quarterly"], "require_gate_review": true, "allow_mode_change": true, "hybrid_gate_sprint_mapping": []}'::jsonb, 'Hybrid/agile/waterfall delivery modes. Off by default; changed only through admin_set_agile_hybrid_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'agile.hybrid' FOR UPDATE;
  cur := public.agile_hybrid_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('agile.hybrid') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'agile.hybrid';
  PERFORM public.log_audit_write('agile_hybrid_settings_update', 'setting', 'agile.hybrid', cur, nxt, btrim(p_reason));
  RETURN public.agile_hybrid_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.agile_hybrid_gate() RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((public.agile_hybrid_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
END $$;

CREATE OR REPLACE FUNCTION public.agile_delivery_modes_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.agile_hybrid_gate();
  RETURN jsonb_build_object('settings', public.agile_hybrid_settings(),
    'delivery_modes', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', m.id, 'scope_kind', m.scope_kind, 'scope_ref', m.scope_ref, 'mode', m.mode, 'cadence', m.cadence,
        'sprint_length_days', m.sprint_length_days, 'gate_codes', m.gate_codes, 'phase_codes', m.phase_codes,
        'gate_sprint_mapping', m.gate_sprint_mapping, 'planning_horizon', m.planning_horizon,
        'reporting_cadence', m.reporting_cadence, 'status', m.status, 'version', m.version,
        'history', coalesce((SELECT jsonb_agg(to_jsonb(h) ORDER BY h.created_at) FROM (
            SELECT from_mode, to_mode, reason, changed_by, created_at
              FROM public.agile_delivery_mode_history WHERE delivery_mode_id = m.id) h), '[]'::jsonb))
        ORDER BY m.scope_kind, m.scope_ref)
      FROM public.agile_delivery_modes m WHERE m.removed_at IS NULL), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.agile_delivery_mode_save(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); st jsonb := public.agile_hybrid_settings();
        cur public.agile_delivery_modes%ROWTYPE; nid uuid; ver int;
BEGIN
  PERFORM public.agile_hybrid_gate();
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce(p_body ->> 'mode', '') NOT IN ('waterfall', 'agile', 'hybrid')
     OR coalesce(p_body ->> 'scope_kind', '') NOT IN ('portfolio', 'programme', 'project', 'team')
     OR char_length(btrim(coalesce(p_body ->> 'scope_ref', ''))) NOT BETWEEN 1 AND 80 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/mode', 'invalid', 'A delivery mode is {scope_kind, scope_ref, mode waterfall|agile|hybrid, cadence?, sprint_length_days?, gate_codes?, phase_codes?, gate_sprint_mapping?}.')));
  END IF;
  -- Hybrid means both worlds are named: gates/phases from the waterfall side and a cadence from the agile side.
  IF p_body ->> 'mode' = 'hybrid'
     AND (coalesce(jsonb_array_length(p_body -> 'gate_codes'), 0) = 0
          OR coalesce(p_body ->> 'cadence', '') = '') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/gate_codes', 'required', 'A hybrid scope names its gates and its sprint cadence.')));
  END IF;
  IF p_body ->> 'mode' = 'agile' AND coalesce(p_body ->> 'cadence', '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/cadence', 'required', 'An agile scope names its cadence.')));
  END IF;
  SELECT * INTO cur FROM public.agile_delivery_modes
   WHERE scope_kind = p_body ->> 'scope_kind' AND scope_ref = p_body ->> 'scope_ref' AND removed_at IS NULL FOR UPDATE;
  IF FOUND AND cur.mode <> p_body ->> 'mode'
     AND NOT coalesce((st ->> 'allow_mode_change')::boolean, true) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Mode changes are switched off in the settings.'));
  END IF;
  INSERT INTO public.agile_delivery_modes (scope_kind, scope_ref, mode, cadence, sprint_length_days, gate_codes,
      phase_codes, gate_sprint_mapping, planning_horizon, reporting_cadence, status, created_by, updated_by)
  VALUES (p_body ->> 'scope_kind', p_body ->> 'scope_ref', p_body ->> 'mode', nullif(p_body ->> 'cadence', ''),
      nullif(p_body ->> 'sprint_length_days', '')::int, coalesce(p_body -> 'gate_codes', '[]'::jsonb),
      coalesce(p_body -> 'phase_codes', '[]'::jsonb), coalesce(p_body -> 'gate_sprint_mapping', '[]'::jsonb),
      nullif(p_body ->> 'planning_horizon', ''), nullif(p_body ->> 'reporting_cadence', ''),
      coalesce(p_body ->> 'status', 'active'), actor, actor)
  ON CONFLICT (scope_kind, scope_ref) WHERE removed_at IS NULL DO UPDATE SET
      mode = EXCLUDED.mode, cadence = EXCLUDED.cadence, sprint_length_days = EXCLUDED.sprint_length_days,
      gate_codes = EXCLUDED.gate_codes, phase_codes = EXCLUDED.phase_codes,
      gate_sprint_mapping = EXCLUDED.gate_sprint_mapping, planning_horizon = EXCLUDED.planning_horizon,
      reporting_cadence = EXCLUDED.reporting_cadence, status = EXCLUDED.status,
      version = public.agile_delivery_modes.version + 1, updated_by = actor, updated_at = now()
  RETURNING id, version INTO nid, ver;
  IF NOT FOUND OR cur.mode IS DISTINCT FROM p_body ->> 'mode' THEN
    INSERT INTO public.agile_delivery_mode_history (delivery_mode_id, from_mode, to_mode, reason, changed_by)
    VALUES (nid, cur.mode, p_body ->> 'mode', btrim(p_reason), actor);
  END IF;
  PERFORM public.log_audit_write('agile_delivery_mode_save', 'agile_delivery_mode', nid::text, NULL,
    jsonb_build_object('scope_ref', p_body ->> 'scope_ref', 'mode', p_body ->> 'mode', 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'version', ver, 'mode', p_body ->> 'mode');
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.agile_delivery_modes, public.agile_delivery_mode_history TO sham_definer;
GRANT SELECT, DELETE ON public.agile_delivery_modes, public.agile_delivery_mode_history TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['agile_hybrid_settings()', 'agile_hybrid_settings_state()', 'admin_set_agile_hybrid_settings(jsonb,text,integer)', 'agile_hybrid_gate()', 'agile_delivery_modes_json()', 'agile_delivery_mode_save(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.agile_hybrid_settings_state(), public.admin_set_agile_hybrid_settings(jsonb,text,integer), public.agile_delivery_modes_json(), public.agile_delivery_mode_save(jsonb,text) TO sham_app;
    REVOKE ALL ON public.agile_delivery_modes, public.agile_delivery_mode_history FROM sham_app;
  END IF;
END $$;


-- Data reset coverage (0152): the new tables are classified delete/sites in data_reset_plan()
-- and placed in the delete order of data_reset_core() (children before parents, before the sites).
-- Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''agile_delivery_mode_history''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''agile_delivery_mode_history'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''agile_delivery_modes'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    hit := hit + 1;
    IF position('''agile_delivery_mode_history''' IN def) = 0 THEN
    IF position('''baseline_entries''' IN def) > 0 THEN
      EXECUTE replace(def, '''baseline_entries''', '''agile_delivery_mode_history'', ''agile_delivery_modes'', ''baseline_entries''');
    ELSE
      RAISE EXCEPTION 'data_reset_core: no delete-order anchor was found';
    END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: function not found'; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('agile_hybrid_delivery_applied', 'workflow', NULL, jsonb_build_object('migration', 9926, 'note', 'Explicit waterfall/agile/hybrid delivery mode per scope with cadence and gate mapping, off by default.'),
        'Global-comparison gaps (migration 9926): Explicit waterfall/agile/hybrid delivery mode per scope with cadence and gate mapping, off by default.');

