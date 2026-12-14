-- 9921_pmo_wbs_structures: WBS dictionary, coding, work packages, control accounts and the OBS/CBS/RBS/WPS/RACI equivalents.
-- Mirror: db/sql/9921_pmo_wbs_structures.sql (kept byte-identical).
-- Additive only, stacked on 9648. The workflow sequence, phases, gates, milestones and tasks are defined ONCE in the
-- pmo.wbs.structures settings (admin edits the lists; nothing is hard-coded here) and a WBS node only references a code
-- from those lists, so there is one source for the sequence. Settings default off; while off every function below
-- answers not_found. Reads reuse the 9648 scope, writes reuse the existing overrides.reassign grant. No new permission.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.pmo_wbs_nodes
  ADD COLUMN IF NOT EXISTS node_kind text NOT NULL DEFAULT 'work_package'
    CHECK (node_kind IN ('summary', 'phase', 'deliverable', 'work_package', 'control_account', 'milestone', 'task')),
  ADD COLUMN IF NOT EXISTS dictionary_description text,
  ADD COLUMN IF NOT EXISTS dictionary_includes text,
  ADD COLUMN IF NOT EXISTS dictionary_excludes text,
  ADD COLUMN IF NOT EXISTS acceptance_criteria text,
  ADD COLUMN IF NOT EXISTS owner_id uuid REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS obs_code text,
  ADD COLUMN IF NOT EXISTS cbs_code text,
  ADD COLUMN IF NOT EXISTS rbs_code text,
  ADD COLUMN IF NOT EXISTS wps_code text,
  ADD COLUMN IF NOT EXISTS control_account_code text,
  ADD COLUMN IF NOT EXISTS workflow_step_code text,
  ADD COLUMN IF NOT EXISTS phase_code text,
  ADD COLUMN IF NOT EXISTS gate_code text,
  ADD COLUMN IF NOT EXISTS task_ref text,
  ADD COLUMN IF NOT EXISTS budget_amount numeric(18,2) CHECK (budget_amount IS NULL OR budget_amount >= 0),
  ADD COLUMN IF NOT EXISTS budget_currency text CHECK (budget_currency IS NULL OR budget_currency ~ '^[A-Z]{3}$');

CREATE TABLE public.pmo_structure_nodes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id),
  structure_kind text NOT NULL CHECK (structure_kind IN ('obs', 'cbs', 'rbs', 'wps')),
  parent_id uuid REFERENCES public.pmo_structure_nodes(id),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 120),
  owner_id uuid REFERENCES public.users(id),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK (parent_id IS NULL OR parent_id <> id)
);
CREATE UNIQUE INDEX pmo_structure_nodes_code_live_idx ON public.pmo_structure_nodes (site_id, structure_kind, code) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_wbs_raci (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  node_id uuid NOT NULL REFERENCES public.pmo_wbs_nodes(id),
  user_id uuid NOT NULL REFERENCES public.users(id),
  role text NOT NULL CHECK (role IN ('R', 'A', 'C', 'I')),
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_wbs_raci_live_idx ON public.pmo_wbs_raci (node_id, user_id, role) WHERE removed_at IS NULL;

CREATE TABLE public.pmo_control_accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 120),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 120),
  wbs_node_id uuid REFERENCES public.pmo_wbs_nodes(id),
  obs_code text,
  cbs_code text,
  cam_id uuid REFERENCES public.users(id),
  budget_amount numeric(18,2) NOT NULL DEFAULT 0 CHECK (budget_amount >= 0),
  budget_currency text CHECK (budget_currency IS NULL OR budget_currency ~ '^[A-Z]{3}$'),
  earned_value_method text NOT NULL DEFAULT 'percent_complete'
    CHECK (earned_value_method IN ('percent_complete', 'zero_hundred', 'fifty_fifty', 'milestone_weighted', 'apportioned', 'level_of_effort')),
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  version integer NOT NULL DEFAULT 1,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE UNIQUE INDEX pmo_control_accounts_code_live_idx ON public.pmo_control_accounts (site_id, code) WHERE removed_at IS NULL;

ALTER TABLE public.pmo_structure_nodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_structure_nodes FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_structure_nodes FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_structure_nodes FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_wbs_raci ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_wbs_raci FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_wbs_raci FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_wbs_raci FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_control_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_control_accounts FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_control_accounts FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_control_accounts FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();


INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.wbs.structures', '{"enabled": false, "coding": {"separator": ".", "pad": 2, "auto_code": false, "max_depth": 6}, "workflow": {"sequence": [], "phases": [], "gates": [], "milestones": [], "tasks": []}, "require_dictionary": false, "require_owner": false, "require_raci_accountable": false, "require_control_account": false, "notify": {"owner": false, "raci": false, "cam": false}, "structure_kinds": ["obs", "cbs", "rbs", "wps"]}'::jsonb, 'WBS dictionary, coding, OBS/CBS/RBS/WPS/RACI, control accounts and the one workflow sequence definition. Off by default; changed only through admin_set_pmo_wbs_structures_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.pmo_wbs_structures_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"enabled": false, "coding": {"separator": ".", "pad": 2, "auto_code": false, "max_depth": 6}, "workflow": {"sequence": [], "phases": [], "gates": [], "milestones": [], "tasks": []}, "require_dictionary": false, "require_owner": false, "require_raci_accountable": false, "require_control_account": false, "notify": {"owner": false, "raci": false, "cam": false}, "structure_kinds": ["obs", "cbs", "rbs", "wps"]}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.wbs.structures';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_wbs_structures_settings_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('settings', public.pmo_wbs_structures_settings(),
    'version', public.settings_etag('pmo.wbs.structures'),
    'updated_at', (SELECT s.updated_at FROM public.settings s WHERE s.key = 'pmo.wbs.structures'));
END $$;

-- Deep validation of the whole settings object: the admin edits lists, never code, and a malformed list is refused here
-- rather than breaking a later save. Workflow entries are {code, name_en, name_ar?, order} with unique codes per list.
CREATE OR REPLACE FUNCTION public.pmo_wbs_structures_settings_valid(p jsonb) RETURNS boolean
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lst text; e jsonb;
BEGIN
  IF jsonb_typeof(p -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p -> 'coding') <> 'object'
     OR coalesce(p #>> ARRAY['coding', 'separator'], '') !~ '^[^A-Za-z0-9]{1,3}$'
     OR coalesce(p #>> ARRAY['coding', 'pad'], '') !~ '^[1-4]$'
     OR jsonb_typeof(p #> ARRAY['coding', 'auto_code']) <> 'boolean'
     OR coalesce(p #>> ARRAY['coding', 'max_depth'], '') !~ '^([1-9]|1[0-2])$'
     OR jsonb_typeof(p -> 'workflow') <> 'object'
     OR jsonb_typeof(p -> 'notify') <> 'object'
     OR jsonb_typeof(p #> ARRAY['notify', 'owner']) <> 'boolean'
     OR jsonb_typeof(p #> ARRAY['notify', 'raci']) <> 'boolean'
     OR jsonb_typeof(p #> ARRAY['notify', 'cam']) <> 'boolean'
     OR jsonb_typeof(p -> 'require_dictionary') <> 'boolean'
     OR jsonb_typeof(p -> 'require_owner') <> 'boolean'
     OR jsonb_typeof(p -> 'require_raci_accountable') <> 'boolean'
     OR jsonb_typeof(p -> 'require_control_account') <> 'boolean'
     OR jsonb_typeof(p -> 'structure_kinds') <> 'array'
     OR jsonb_array_length(p -> 'structure_kinds') NOT BETWEEN 1 AND 4
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p -> 'structure_kinds') k WHERE k NOT IN ('obs', 'cbs', 'rbs', 'wps'))
     OR (SELECT count(DISTINCT k) FROM jsonb_array_elements_text(p -> 'structure_kinds') k) <> jsonb_array_length(p -> 'structure_kinds')
  THEN RETURN false; END IF;
  FOREACH lst IN ARRAY ARRAY['sequence', 'phases', 'gates', 'milestones', 'tasks'] LOOP
    IF jsonb_typeof(p #> ARRAY['workflow', lst]) <> 'array'
       OR jsonb_array_length(p #> ARRAY['workflow', lst]) > 200 THEN RETURN false; END IF;
    FOR e IN SELECT value FROM jsonb_array_elements(p #> ARRAY['workflow', lst]) LOOP
      IF jsonb_typeof(e) <> 'object'
         OR coalesce(e ->> 'code', '') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'
         OR char_length(btrim(coalesce(e ->> 'name_en', ''))) NOT BETWEEN 1 AND 120
         OR char_length(coalesce(e ->> 'name_ar', '')) > 120
         OR coalesce(e ->> 'order', '') !~ '^[0-9]{1,4}$' THEN RETURN false; END IF;
    END LOOP;
    IF (SELECT count(DISTINCT x ->> 'code') FROM jsonb_array_elements(p #> ARRAY['workflow', lst]) x)
       <> jsonb_array_length(p #> ARRAY['workflow', lst]) THEN RETURN false; END IF;
  END LOOP;
  RETURN true;
END $$;

-- One notification door for this module: the central notify_emit engine, kind wbs_assignment, actor excluded by the caller.
CREATE OR REPLACE FUNCTION public.pmo_wbs_notify(p_recipients uuid[], p_title text, p_body text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce(cardinality(p_recipients), 0) = 0 THEN RETURN; END IF;
  PERFORM public.notify_emit(p_recipients, 'wbs_assignment', p_title, p_body, '/workload', NULL, NULL, 'pmo_wbs', 'title_window', interval '1 day');
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_wbs_structures_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys('{"enabled": false, "coding": {"separator": ".", "pad": 2, "auto_code": false, "max_depth": 6}, "workflow": {"sequence": [], "phases": [], "gates": [], "milestones": [], "tasks": []}, "require_dictionary": false, "require_owner": false, "require_raci_accountable": false, "require_control_account": false, "notify": {"owner": false, "raci": false, "cam": false}, "structure_kinds": ["obs", "cbs", "rbs", "wps"]}'::jsonb)))
     OR jsonb_typeof(p_body -> 'enabled') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'The settings object carries only the known keys and an enabled flag.')));
  END IF;
  nxt := ('{"enabled": false, "coding": {"separator": ".", "pad": 2, "auto_code": false, "max_depth": 6}, "workflow": {"sequence": [], "phases": [], "gates": [], "milestones": [], "tasks": []}, "require_dictionary": false, "require_owner": false, "require_raci_accountable": false, "require_control_account": false, "notify": {"owner": false, "raci": false, "cam": false}, "structure_kinds": ["obs", "cbs", "rbs", "wps"]}'::jsonb) || p_body;
  IF NOT public.pmo_wbs_structures_settings_valid(nxt) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'Coding, workflow lists (sequence/phases/gates/milestones/tasks), notify flags and structure kinds must be well formed, with unique codes per list.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.wbs.structures', '{"enabled": false, "coding": {"separator": ".", "pad": 2, "auto_code": false, "max_depth": 6}, "workflow": {"sequence": [], "phases": [], "gates": [], "milestones": [], "tasks": []}, "require_dictionary": false, "require_owner": false, "require_raci_accountable": false, "require_control_account": false, "notify": {"owner": false, "raci": false, "cam": false}, "structure_kinds": ["obs", "cbs", "rbs", "wps"]}'::jsonb, 'WBS dictionary, coding, OBS/CBS/RBS/WPS/RACI, control accounts and the one workflow sequence definition. Off by default; changed only through admin_set_pmo_wbs_structures_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.wbs.structures' FOR UPDATE;
  cur := public.pmo_wbs_structures_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.wbs.structures') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.wbs.structures';
  PERFORM public.log_audit_write('pmo_wbs_structures_settings_update', 'setting', 'pmo.wbs.structures', cur, nxt, btrim(p_reason));
  RETURN public.pmo_wbs_structures_settings_state();
END $$;


CREATE OR REPLACE FUNCTION public.pmo_wbs_structures_gate(p_write boolean) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT coalesce((public.pmo_wbs_structures_settings() ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN public.pmo_wbs_scope(p_write);
END $$;

-- A code must come from the one settings list when that list is defined (one source for sequence/phase/gate/milestone/task).
CREATE OR REPLACE FUNCTION public.pmo_wbs_workflow_code_ok(p_list text, p_code text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p_code IS NULL
      OR coalesce(jsonb_array_length(public.pmo_wbs_structures_settings() #> ARRAY['workflow', p_list]), 0) = 0
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(public.pmo_wbs_structures_settings() #> ARRAY['workflow', p_list]) e
                  WHERE e ->> 'code' = p_code)
$$;

CREATE OR REPLACE FUNCTION public.pmo_structure_nodes_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[];
BEGIN
  regs := public.pmo_wbs_structures_gate(false);
  IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site AND region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN jsonb_build_object('site_id', p_site, 'settings', public.pmo_wbs_structures_settings(),
    'structures', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.structure_kind, x.code) FROM (
      SELECT id, structure_kind, parent_id, code, name_en, name_ar, owner_id, version
        FROM public.pmo_structure_nodes WHERE site_id = p_site AND removed_at IS NULL) x), '[]'::jsonb),
    'control_accounts', coalesce((SELECT jsonb_agg(to_jsonb(y) ORDER BY y.code) FROM (
      SELECT id, code, name_en, name_ar, wbs_node_id, obs_code, cbs_code, cam_id, budget_amount, budget_currency,
             earned_value_method, status, version
        FROM public.pmo_control_accounts WHERE site_id = p_site AND removed_at IS NULL) y), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_structure_node_save(p_site uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; nid uuid; ver int;
BEGIN
  regs := public.pmo_wbs_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site AND region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF coalesce(p_body ->> 'structure_kind', '') NOT IN (SELECT k FROM jsonb_array_elements_text(public.pmo_wbs_structures_settings() -> 'structure_kinds') k)
     OR (nullif(p_body ->> 'parent_id', '') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.pmo_structure_nodes par WHERE par.id = (p_body ->> 'parent_id')::uuid
            AND par.site_id = p_site AND par.structure_kind = p_body ->> 'structure_kind' AND par.removed_at IS NULL
            AND par.code <> p_body ->> 'code'))
     OR coalesce(p_body ->> 'code', '') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'
     OR char_length(btrim(coalesce(p_body ->> 'name_en', ''))) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/code', 'invalid', 'A structure node is {structure_kind (from the settings kinds), code, name_en, name_ar?, parent_id?, owner_id?}; the parent is a live node of the same kind on the same site.')));
  END IF;
  INSERT INTO public.pmo_structure_nodes (site_id, structure_kind, parent_id, code, name_en, name_ar, owner_id, created_by, updated_by)
  VALUES (p_site, p_body ->> 'structure_kind', nullif(p_body ->> 'parent_id', '')::uuid, p_body ->> 'code',
          btrim(p_body ->> 'name_en'), nullif(btrim(coalesce(p_body ->> 'name_ar', '')), ''),
          nullif(p_body ->> 'owner_id', '')::uuid, actor, actor)
  ON CONFLICT (site_id, structure_kind, code) WHERE removed_at IS NULL
  DO UPDATE SET parent_id = EXCLUDED.parent_id, name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar,
                owner_id = EXCLUDED.owner_id, version = public.pmo_structure_nodes.version + 1,
                updated_by = actor, updated_at = now()
  RETURNING id, version INTO nid, ver;
  IF coalesce((public.pmo_wbs_structures_settings() #>> ARRAY['notify', 'owner'])::boolean, false)
     AND nullif(p_body ->> 'owner_id', '') IS NOT NULL AND (p_body ->> 'owner_id')::uuid <> actor THEN
    PERFORM public.pmo_wbs_notify(ARRAY[(p_body ->> 'owner_id')::uuid], 'WBS structure assigned to you',
      upper(p_body ->> 'structure_kind') || ' ' || (p_body ->> 'code') || ' is assigned to you.');
  END IF;
  PERFORM public.log_audit_write('pmo_structure_node_save', 'pmo_structure_node', nid::text, NULL,
    jsonb_build_object('site_id', p_site, 'kind', p_body ->> 'structure_kind', 'code', p_body ->> 'code', 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'version', ver);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_control_account_save(p_site uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; nid uuid; ver int;
BEGIN
  regs := public.pmo_wbs_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site AND region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF coalesce(p_body ->> 'code', '') !~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'
     OR char_length(btrim(coalesce(p_body ->> 'name_en', ''))) NOT BETWEEN 1 AND 120
     OR coalesce(p_body ->> 'earned_value_method', 'percent_complete') NOT IN
        ('percent_complete', 'zero_hundred', 'fifty_fifty', 'milestone_weighted', 'apportioned', 'level_of_effort')
     OR coalesce(p_body ->> 'status', 'open') NOT IN ('open', 'closed')
     OR (nullif(p_body ->> 'wbs_node_id', '') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.pmo_wbs_nodes n WHERE n.id = (p_body ->> 'wbs_node_id')::uuid AND n.site_id = p_site AND n.removed_at IS NULL))
     OR (nullif(p_body ->> 'obs_code', '') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.pmo_structure_nodes x WHERE x.site_id = p_site AND x.structure_kind = 'obs' AND x.code = p_body ->> 'obs_code' AND x.removed_at IS NULL))
     OR (nullif(p_body ->> 'cbs_code', '') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.pmo_structure_nodes x WHERE x.site_id = p_site AND x.structure_kind = 'cbs' AND x.code = p_body ->> 'cbs_code' AND x.removed_at IS NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/code', 'invalid', 'A control account is {code, name_en, wbs_node_id?, obs_code?, cbs_code?, cam_id?, budget_amount, budget_currency?, earned_value_method, status?}; linked WBS/OBS/CBS codes must exist on the site.')));
  END IF;
  INSERT INTO public.pmo_control_accounts (site_id, code, name_en, name_ar, wbs_node_id, obs_code, cbs_code, cam_id,
      budget_amount, budget_currency, earned_value_method, status, created_by, updated_by)
  VALUES (p_site, p_body ->> 'code', btrim(p_body ->> 'name_en'), nullif(btrim(coalesce(p_body ->> 'name_ar', '')), ''),
      nullif(p_body ->> 'wbs_node_id', '')::uuid, nullif(p_body ->> 'obs_code', ''), nullif(p_body ->> 'cbs_code', ''),
      nullif(p_body ->> 'cam_id', '')::uuid, coalesce((p_body ->> 'budget_amount')::numeric, 0),
      nullif(p_body ->> 'budget_currency', ''), coalesce(p_body ->> 'earned_value_method', 'percent_complete'), coalesce(p_body ->> 'status', 'open'), actor, actor)
  ON CONFLICT (site_id, code) WHERE removed_at IS NULL
  DO UPDATE SET name_en = EXCLUDED.name_en, name_ar = EXCLUDED.name_ar, wbs_node_id = EXCLUDED.wbs_node_id,
                obs_code = EXCLUDED.obs_code, cbs_code = EXCLUDED.cbs_code, cam_id = EXCLUDED.cam_id,
                budget_amount = EXCLUDED.budget_amount, budget_currency = EXCLUDED.budget_currency,
                earned_value_method = EXCLUDED.earned_value_method, status = EXCLUDED.status,
                version = public.pmo_control_accounts.version + 1, updated_by = actor, updated_at = now()
  RETURNING id, version INTO nid, ver;
  IF coalesce((public.pmo_wbs_structures_settings() #>> ARRAY['notify', 'cam'])::boolean, false)
     AND nullif(p_body ->> 'cam_id', '') IS NOT NULL AND (p_body ->> 'cam_id')::uuid <> actor THEN
    PERFORM public.pmo_wbs_notify(ARRAY[(p_body ->> 'cam_id')::uuid], 'Control account assigned to you',
      'Control account ' || (p_body ->> 'code') || ' is assigned to you.');
  END IF;
  PERFORM public.log_audit_write('pmo_control_account_save', 'pmo_control_account', nid::text, NULL,
    jsonb_build_object('site_id', p_site, 'code', p_body ->> 'code', 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'version', ver);
END $$;

-- The dictionary/structure assignment of one node, with its RACI set replaced as a whole. Exactly one Accountable
-- when the settings require it; workflow/phase/gate codes must come from the one settings definition when defined.
CREATE OR REPLACE FUNCTION public.pmo_wbs_node_structure_save(p_site uuid, p_node uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; st jsonb := public.pmo_wbs_structures_settings(); e jsonb; ver int;
BEGIN
  regs := public.pmo_wbs_structures_gate(true);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT EXISTS (SELECT 1 FROM public.pmo_wbs_nodes n JOIN public.sites s ON s.id = n.site_id
                  WHERE n.id = p_node AND n.site_id = p_site AND n.removed_at IS NULL
                    AND (regs IS NULL OR s.region_id = ANY (regs))) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF coalesce(p_body ->> 'node_kind', 'work_package') NOT IN
       ('summary', 'phase', 'deliverable', 'work_package', 'control_account', 'milestone', 'task')
     OR NOT public.pmo_wbs_workflow_code_ok('sequence', nullif(p_body ->> 'workflow_step_code', ''))
     OR NOT public.pmo_wbs_workflow_code_ok('phases', nullif(p_body ->> 'phase_code', ''))
     OR NOT public.pmo_wbs_workflow_code_ok('gates', nullif(p_body ->> 'gate_code', ''))
     OR NOT public.pmo_wbs_workflow_code_ok('milestones', nullif(p_body ->> 'milestone_code', ''))
     OR NOT public.pmo_wbs_workflow_code_ok('tasks', nullif(p_body ->> 'task_ref', ''))
     OR EXISTS (SELECT 1 FROM (VALUES ('obs', nullif(p_body ->> 'obs_code', '')), ('cbs', nullif(p_body ->> 'cbs_code', '')),
                                        ('rbs', nullif(p_body ->> 'rbs_code', '')), ('wps', nullif(p_body ->> 'wps_code', ''))) v(kind, code)
                 WHERE v.code IS NOT NULL AND NOT EXISTS (
                   SELECT 1 FROM public.pmo_structure_nodes x WHERE x.site_id = p_site AND x.structure_kind = v.kind
                     AND x.code = v.code AND x.removed_at IS NULL))
     OR (nullif(p_body ->> 'control_account_code', '') IS NOT NULL AND NOT EXISTS (
          SELECT 1 FROM public.pmo_control_accounts ca WHERE ca.site_id = p_site
            AND ca.code = p_body ->> 'control_account_code' AND ca.removed_at IS NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/workflow_step_code', 'invalid', 'Node kind and workflow/phase/gate/milestone/task codes come from the pmo.wbs.structures settings lists; OBS/CBS/RBS/WPS and control-account codes must exist on the site.')));
  END IF;
  IF coalesce((st ->> 'require_dictionary')::boolean, false)
     AND char_length(btrim(coalesce(p_body ->> 'dictionary_description', ''))) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/dictionary_description', 'required', 'The settings require a dictionary description on every node.')));
  END IF;
  IF coalesce((st ->> 'require_owner')::boolean, false) AND nullif(p_body ->> 'owner_id', '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/owner_id', 'required', 'The settings require a node owner.')));
  END IF;
  IF coalesce((st ->> 'require_control_account')::boolean, false)
     AND coalesce(p_body ->> 'node_kind', 'work_package') = 'work_package'
     AND nullif(p_body ->> 'control_account_code', '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/control_account_code', 'required', 'The settings require a control account on every work package.')));
  END IF;
  IF p_body ? 'raci' AND EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_body -> 'raci', '[]'::jsonb)) r
                                  WHERE coalesce(r ->> 'role', '') NOT IN ('R', 'A', 'C', 'I')
                                     OR nullif(r ->> 'user_id', '') IS NULL) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/raci', 'invalid', 'RACI entries are {user_id, role R|A|C|I}.')));
  END IF;
  IF coalesce((st ->> 'require_raci_accountable')::boolean, false) AND (
       CASE WHEN p_body ? 'raci' THEN
         (SELECT count(*) FROM jsonb_array_elements(coalesce(p_body -> 'raci', '[]'::jsonb)) r WHERE r ->> 'role' = 'A') <> 1
         OR (SELECT count(*) FROM jsonb_array_elements(coalesce(p_body -> 'raci', '[]'::jsonb)) r WHERE r ->> 'role' = 'R') < 1
       ELSE
         (SELECT count(*) FROM public.pmo_wbs_raci r WHERE r.node_id = p_node AND r.removed_at IS NULL AND r.role = 'A') <> 1
         OR (SELECT count(*) FROM public.pmo_wbs_raci r WHERE r.node_id = p_node AND r.removed_at IS NULL AND r.role = 'R') < 1
       END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/raci', 'invalid', 'Exactly one Accountable (A) and at least one Responsible (R) per node.')));
  END IF;
  UPDATE public.pmo_wbs_nodes SET
    node_kind = coalesce(p_body ->> 'node_kind', node_kind),
    dictionary_description = nullif(btrim(coalesce(p_body ->> 'dictionary_description', '')), ''),
    dictionary_includes = nullif(btrim(coalesce(p_body ->> 'dictionary_includes', '')), ''),
    dictionary_excludes = nullif(btrim(coalesce(p_body ->> 'dictionary_excludes', '')), ''),
    acceptance_criteria = nullif(btrim(coalesce(p_body ->> 'acceptance_criteria', '')), ''),
    owner_id = nullif(p_body ->> 'owner_id', '')::uuid,
    obs_code = nullif(p_body ->> 'obs_code', ''), cbs_code = nullif(p_body ->> 'cbs_code', ''),
    rbs_code = nullif(p_body ->> 'rbs_code', ''), wps_code = nullif(p_body ->> 'wps_code', ''),
    control_account_code = nullif(p_body ->> 'control_account_code', ''),
    workflow_step_code = nullif(p_body ->> 'workflow_step_code', ''),
    phase_code = nullif(p_body ->> 'phase_code', ''), gate_code = nullif(p_body ->> 'gate_code', ''),
    milestone_code = nullif(p_body ->> 'milestone_code', ''),
    task_ref = nullif(p_body ->> 'task_ref', ''),
    budget_amount = nullif(p_body ->> 'budget_amount', '')::numeric,
    budget_currency = nullif(p_body ->> 'budget_currency', ''),
    version = version + 1, updated_by = actor, updated_at = now()
  WHERE id = p_node RETURNING version INTO ver;
  IF p_body ? 'raci' THEN
    UPDATE public.pmo_wbs_raci SET removed_at = now() WHERE node_id = p_node AND removed_at IS NULL;
    FOR e IN SELECT value FROM jsonb_array_elements(coalesce(p_body -> 'raci', '[]'::jsonb)) LOOP
      INSERT INTO public.pmo_wbs_raci (node_id, user_id, role, created_by)
      VALUES (p_node, (e ->> 'user_id')::uuid, e ->> 'role', actor)
      ON CONFLICT (node_id, user_id, role) WHERE removed_at IS NULL DO NOTHING;
    END LOOP;
  END IF;
  IF coalesce((st #>> ARRAY['notify', 'owner'])::boolean, false)
     AND nullif(p_body ->> 'owner_id', '') IS NOT NULL AND (p_body ->> 'owner_id')::uuid <> actor THEN
    PERFORM public.pmo_wbs_notify(ARRAY[(p_body ->> 'owner_id')::uuid], 'WBS node assigned to you',
      'A WBS node dictionary entry is assigned to you.');
  END IF;
  IF coalesce((st #>> ARRAY['notify', 'raci'])::boolean, false) AND p_body ? 'raci' THEN
    PERFORM public.pmo_wbs_notify(
      (SELECT array_agg(DISTINCT (r ->> 'user_id')::uuid) FROM jsonb_array_elements(coalesce(p_body -> 'raci', '[]'::jsonb)) r
        WHERE r ->> 'role' IN ('R', 'A') AND (r ->> 'user_id')::uuid <> actor),
      'WBS responsibility assigned to you', 'You hold a Responsible/Accountable role on a WBS node.');
  END IF;
  PERFORM public.log_audit_write('pmo_wbs_node_structure_save', 'pmo_wbs_node', p_node::text, NULL,
    jsonb_build_object('site_id', p_site, 'version', ver), btrim(p_reason));
  RETURN jsonb_build_object('id', p_node, 'version', ver);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_wbs_dictionary_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[];
BEGIN
  regs := public.pmo_wbs_structures_gate(false);
  IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site AND region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  RETURN jsonb_build_object('site_id', p_site, 'settings', public.pmo_wbs_structures_settings(),
    'dictionary', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'id', n.id, 'parent_id', n.parent_id, 'code', n.code, 'name', n.name, 'name_ar', n.name_ar,
        'node_kind', n.node_kind, 'dictionary_description', n.dictionary_description,
        'dictionary_includes', n.dictionary_includes, 'dictionary_excludes', n.dictionary_excludes,
        'acceptance_criteria', n.acceptance_criteria, 'owner_id', n.owner_id,
        'obs_code', n.obs_code, 'cbs_code', n.cbs_code, 'rbs_code', n.rbs_code, 'wps_code', n.wps_code,
        'control_account_code', n.control_account_code, 'workflow_step_code', n.workflow_step_code,
        'phase_code', n.phase_code, 'gate_code', n.gate_code, 'milestone_code', n.milestone_code,
        'task_ref', n.task_ref, 'budget_amount', n.budget_amount, 'budget_currency', n.budget_currency,
        'raci', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', r.user_id, 'role', r.role) ORDER BY r.role)
                            FROM public.pmo_wbs_raci r WHERE r.node_id = n.id AND r.removed_at IS NULL), '[]'::jsonb))
        ORDER BY n.code)
      FROM public.pmo_wbs_nodes n WHERE n.site_id = p_site AND n.removed_at IS NULL), '[]'::jsonb));
END $$;

-- The next child code under a parent (or at the root), by the coding settings: parent code + separator + padded number.
CREATE OR REPLACE FUNCTION public.pmo_wbs_coding_next(p_site uuid, p_parent uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; st jsonb := public.pmo_wbs_structures_settings(); sep text; pad int; prefix text; nxt int;
BEGIN
  regs := public.pmo_wbs_structures_gate(false);
  IF regs IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.sites WHERE id = p_site AND region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  sep := coalesce(st #>> ARRAY['coding', 'separator'], '.');
  pad := greatest(1, least(4, coalesce((st #>> ARRAY['coding', 'pad'])::int, 2)));
  SELECT code INTO prefix FROM public.pmo_wbs_nodes WHERE id = p_parent AND site_id = p_site AND removed_at IS NULL;
  IF p_parent IS NOT NULL AND prefix IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  -- the next number follows the highest numeric suffix among the siblings, so a hidden node never causes a reuse
  SELECT coalesce(max((regexp_match(code, '([0-9]+)$'))[1]::integer), 0) + 1 INTO nxt FROM public.pmo_wbs_nodes
   WHERE site_id = p_site AND parent_id IS NOT DISTINCT FROM p_parent AND code ~ '[0-9]$';
  RETURN jsonb_build_object('code', CASE WHEN prefix IS NULL THEN lpad(nxt::text, pad, '0')
                                         ELSE prefix || sep || lpad(nxt::text, pad, '0') END,
                            'auto_code', coalesce((st #>> ARRAY['coding', 'auto_code'])::boolean, false),
                            'depth', CASE WHEN prefix IS NULL THEN 1
                                          ELSE array_length(string_to_array(prefix, sep), 1) + 1 END,
                            'max_depth', coalesce((st #>> ARRAY['coding', 'max_depth'])::integer, 6),
                            'within_max_depth', (CASE WHEN prefix IS NULL THEN 1
                                                      ELSE array_length(string_to_array(prefix, sep), 1) + 1 END)
                                                <= coalesce((st #>> ARRAY['coding', 'max_depth'])::integer, 6));
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_structure_nodes, public.pmo_wbs_raci, public.pmo_control_accounts TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_structure_nodes, public.pmo_wbs_raci, public.pmo_control_accounts TO pmis_reset_owner;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_wbs_structures_settings()', 'pmo_wbs_structures_settings_state()', 'admin_set_pmo_wbs_structures_settings(jsonb,text,integer)', 'pmo_wbs_structures_gate(boolean)', 'pmo_wbs_workflow_code_ok(text,text)', 'pmo_wbs_structures_settings_valid(jsonb)', 'pmo_wbs_notify(uuid[],text,text)', 'pmo_structure_nodes_json(uuid)', 'pmo_structure_node_save(uuid,jsonb,text)', 'pmo_control_account_save(uuid,jsonb,text)', 'pmo_wbs_node_structure_save(uuid,uuid,jsonb,text)', 'pmo_wbs_dictionary_json(uuid)', 'pmo_wbs_coding_next(uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_wbs_structures_settings_state(), public.admin_set_pmo_wbs_structures_settings(jsonb,text,integer), public.pmo_structure_nodes_json(uuid), public.pmo_structure_node_save(uuid,jsonb,text), public.pmo_control_account_save(uuid,jsonb,text), public.pmo_wbs_node_structure_save(uuid,uuid,jsonb,text), public.pmo_wbs_dictionary_json(uuid), public.pmo_wbs_coding_next(uuid,uuid) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.pmo_structure_nodes, public.pmo_wbs_raci, public.pmo_control_accounts FROM sham_app, pmis_app;
  END IF;
END $$;


-- The notification kind joins the central catalogue when the catalogue door is present (guarded: delivery never depends on it).
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  IF to_regprocedure('public.notif_catalogue()') IS NOT NULL THEN
    def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
    IF position('''wbs_assignment''' IN def) = 0 AND position(anchor IN def) > 0 THEN
      EXECUTE replace(def, anchor, E',\n    (74, ''wbs_assignment'', ''tasks'', ''WBS assignment'', ''تكليف في هيكل العمل'', ''wbs_assignment'', ARRAY[''holder''], false, false, false, false)' || anchor);
    END IF;
  END IF;
END $$;

-- Data reset coverage (0152): the new tables are classified delete/sites in data_reset_plan()
-- and placed in the delete order of data_reset_core() (children before parents, before the sites).
-- Both patches are idempotent: a table already classified is left alone.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_wbs_raci''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''pmo_wbs_raci'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_control_accounts'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_structure_nodes'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'','; hit int := 0;
BEGIN
  -- Only the overload carrying the cascaded delete list is patched (9648/10946 style):
  -- a legacy overload without the marker is not the delete order and must not fail
  -- the migration. Children (raci, control accounts) before the structure nodes,
  -- all before the sites.
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''pmo_wbs_raci''' IN def) = 0 THEN
        EXECUTE replace(def, marker, '''pmo_wbs_raci'', ''pmo_control_accounts'', ''pmo_structure_nodes'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

-- Settings registry (9639): declare pmo.wbs.structures and launch.scenario once with their seed
-- defaults so the completeness check stays empty and an admin sees them in one place. Both are
-- off by default. launch.scenario is seeded by 10946, which runs before the registry (9639) in
-- lexical order on a fresh install, so its declaration lands here (9921, after 9639); 10946 also
-- carries a guarded declaration for existing installs. ON CONFLICT keeps one row either way.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.wbs.structures', 'pmo', 'object', '{"enabled": false, "coding": {"separator": ".", "pad": 2, "auto_code": false, "max_depth": 6}, "workflow": {"sequence": [], "phases": [], "gates": [], "milestones": [], "tasks": []}, "require_dictionary": false, "require_owner": false, "require_raci_accountable": false, "require_control_account": false, "notify": {"owner": false, "raci": false, "cam": false}, "structure_kinds": ["obs", "cbs", "rbs", "wps"]}'::jsonb, 'admin_set_pmo_wbs_structures_settings', '/settings/screens/wbs', 'WBS dictionary, coding, OBS/CBS/RBS/WPS/RACI, control accounts and the one workflow sequence definition (migration 9921). Off by default; changed only through admin_set_pmo_wbs_structures_settings with a reason and If-Match, audited.',
   'wbs structures (9921): key seeded by this migration, declared with its seed default and owner door', now(), ARRAY['global'], '{"required_keys":["enabled","coding","workflow","notify","structure_kinds"]}'::jsonb, '{"control":"json","section":"screens/wbs","label_en":"WBS structures","label_ar":"هياكل تجزئة العمل","order":170}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/screens/wbs","en":"Settings: WBS","ar":"الإعدادات: هيكل تجزئة العمل"}]'::jsonb),
  ('launch.scenario', 'pmo', 'object', '{"enabled": false, "material_ready_pct": 100, "material_amber_pct": 80, "scenario_cost_weight": 40, "scenario_time_weight": 30, "scenario_risk_weight": 15, "scenario_benefit_weight": 15, "require_approved_before_promote": true, "notify_admins": true}'::jsonb, 'admin_set_launch_scenario_settings', '/settings/registry', 'Launch waves, material readiness by site and wave, scenario compare and promote (migration 10946). Off by default; changed only through admin_set_launch_scenario_settings with a reason and If-Match, audited.',
   'launch scenario pack (10946): key seeded by 10946, declared here because 10946 runs before the registry (9639) in lexical order', now(), ARRAY['global'], '{"required_keys":["enabled"]}'::jsonb, '{"control":"json","section":"pmo","label_en":"Launch and scenarios","label_ar":"الإطلاق والسيناريوهات","order":171}'::jsonb, '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb, '[{"surface":"web","route":"/settings/registry","en":"Settings registry screen","ar":"شاشة سجل الإعدادات"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_wbs_structures_applied', 'workflow', NULL, jsonb_build_object('migration', 9921, 'note', 'WBS dictionary, coding, work packages, control accounts, OBS/CBS/RBS/WPS/RACI and the one workflow sequence definition, off by default.'),
        'Global-comparison gaps (migration 9921): WBS dictionary, coding, work packages, control accounts, OBS/CBS/RBS/WPS/RACI and the one workflow sequence definition, off by default.');

-- Project isolation (9183/9432/9887): pmo_structure_nodes and pmo_control_accounts
-- carry a site_id, so they take the same restrictive policy the 9887 sweep adds to
-- site-bound tables; added here too because 9887 runs before 9921 in lexical order
-- and its sweep cannot see tables this migration creates. Guarded so this carrier
-- also applies before the isolation functions merge.
DO 13423 BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS project_isolation ON public.pmo_structure_nodes';
    EXECUTE 'CREATE POLICY project_isolation ON public.pmo_structure_nodes AS RESTRICTIVE FOR ALL USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))';
    EXECUTE 'DROP POLICY IF EXISTS project_isolation ON public.pmo_control_accounts';
    EXECUTE 'CREATE POLICY project_isolation ON public.pmo_control_accounts AS RESTRICTIVE FOR ALL USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))';
  END IF;
END 13423;
