-- 9685_scenario_identity (PMO bundle J-3, 3f, 2026-12-11): one shared scenario identity.
-- Mirror: db/sql/9685_scenario_identity.sql (kept byte-identical).
--
-- WHAT. Funding scenarios (PMO-02, #3863, unmerged) and capacity/schedule simulation (PMO-06,
-- #3873, and the what-if carrier #1933, both unmerged) keep three separate scenario stores with no
-- shared identity. This migration makes the shared identity the rule: pmo_scenarios is the one
-- identity table (code, kind funding/capacity/schedule/combined, label, draft/active/archived), and
-- pmo_scenario_refs links each side's own rows to it (source_kind funding/capacity/schedule/
-- simulation, source_id as text). Neither side is built here — both are unmerged — so a ref is text
-- until their tables land, and a verification query can check that refs resolve once they do; the
-- identity and the link are what this bundle owns. What stays separate by design, and is declared
-- so in the spec: the delivery-scenario applicability on main (a site's delivery scenario —
-- new_build, expansion, hot_swap, cold_swap, relocation — which decides which SLA rules apply to
-- the site's tasks, migration 0052). That is a different domain (which rules apply), not a funding
-- or simulation scenario, and it is not linked here.
--
-- WHO. Writes: a System Admin only (pmo_baseline_scope, migration 9680). Reads: the caller's
-- regions of sites view for the list; the identity itself carries no region data. Every write
-- carries a reason and is audited. Archived is terminal: an archived scenario takes no new links.
-- Spec: docs/specs/pmo-bundle-j3-baseline-measurement.md.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE public.pmo_scenarios (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code text NOT NULL UNIQUE CHECK (code ~ '^[a-z0-9][a-z0-9_-]{0,39}$'),
  kind text NOT NULL CHECK (kind IN ('funding', 'capacity', 'schedule', 'combined', 'monte_carlo')),
  label text NOT NULL CHECK (char_length(btrim(label)) BETWEEN 1 AND 120),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'archived')),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz
);
CREATE TABLE public.pmo_scenario_refs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scenario_id uuid NOT NULL REFERENCES public.pmo_scenarios (id),
  source_kind text NOT NULL CHECK (source_kind IN ('funding', 'capacity', 'schedule', 'simulation', 'monte_carlo', 'portfolio', 'roadmap')),
  source_id text NOT NULL CHECK (char_length(btrim(source_id)) BETWEEN 1 AND 200),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scenario_id, source_kind, source_id)
);
CREATE INDEX pmo_scenario_refs_source_idx ON public.pmo_scenario_refs (source_kind, source_id);

ALTER TABLE public.pmo_scenarios ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_scenarios FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_scenarios FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_scenarios FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_scenario_refs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_scenario_refs FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_scenario_refs FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_scenario_refs FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

CREATE OR REPLACE FUNCTION public.pmo_scenarios_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'kind', s.kind,
           'label', s.label, 'status', s.status, 'created_at', s.created_at, 'archived_at', s.archived_at,
           'refs', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_kind', r.source_kind, 'source_id', r.source_id)
             ORDER BY r.source_kind, r.source_id), '[]'::jsonb) FROM public.pmo_scenario_refs r WHERE r.scenario_id = s.id))
         ORDER BY s.code) FROM public.pmo_scenarios s), '[]'::jsonb),
    'can_write', public.app_user_is_system_admin(public.app_actor()));
END $$;

CREATE OR REPLACE FUNCTION public.pmo_scenario_json(p_scenario_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.pmo_scenarios%ROWTYPE;
BEGIN
  PERFORM public.pmo_baseline_scope(false);
  SELECT * INTO s FROM public.pmo_scenarios WHERE id = p_scenario_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', s.id, 'code', s.code, 'kind', s.kind, 'label', s.label, 'status', s.status,
    'created_at', s.created_at, 'archived_at', s.archived_at,
    'refs', (SELECT coalesce(jsonb_agg(jsonb_build_object('source_kind', r.source_kind, 'source_id', r.source_id)
      ORDER BY r.source_kind, r.source_id), '[]'::jsonb) FROM public.pmo_scenario_refs r WHERE r.scenario_id = s.id),
    'can_write', public.app_user_is_system_admin(public.app_actor()));
END $$;

-- Create one scenario identity. The code is the stable handle both sides link by.
CREATE OR REPLACE FUNCTION public.pmo_scenario_create(p_code text, p_kind text, p_label text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE pcode text := lower(btrim(coalesce(p_code, ''))); lbl text := btrim(coalesce(p_label, '')); row public.pmo_scenarios%ROWTYPE;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  IF pcode !~ '^[a-z0-9][a-z0-9_-]{0,39}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'invalid', 'message', 'A code of 1 to 40 lowercase letters, digits, dashes or underscores.'))));
  END IF;
  IF p_kind NOT IN ('funding', 'capacity', 'schedule', 'combined', 'monte_carlo') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'Kind is funding, capacity, schedule or combined.'))));
  END IF;
  IF char_length(lbl) NOT BETWEEN 1 AND 120 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/label', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.'))));
  END IF;
  IF EXISTS (SELECT 1 FROM public.pmo_scenarios WHERE code = pcode) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/code', 'code', 'duplicate', 'message', 'A scenario with this code already exists.'))));
  END IF;
  INSERT INTO public.pmo_scenarios (code, kind, label, created_by) VALUES (pcode, p_kind, lbl, public.app_actor()) RETURNING * INTO row;
  PERFORM public.log_audit_write('scenario_create', 'pmo_scenario', row.id::text, NULL,
    jsonb_build_object('code', pcode, 'kind', p_kind), btrim(p_reason), NULL, NULL);
  RETURN public.pmo_scenario_json(row.id);
END $$;

-- Link one side's row to the shared identity (funding scenario, capacity/schedule simulation, or
-- a simulation run). The ref is text until the funding and simulation tables land; an archived
-- scenario takes no new links.
CREATE OR REPLACE FUNCTION public.pmo_scenario_link(p_scenario_id uuid, p_source_kind text, p_source_id text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.pmo_scenarios%ROWTYPE; sid text := btrim(coalesce(p_source_id, ''));
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO s FROM public.pmo_scenarios WHERE id = p_scenario_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF s.status = 'archived' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'An archived scenario takes no new links.')); END IF;
  IF p_source_kind NOT IN ('funding', 'capacity', 'schedule', 'simulation', 'monte_carlo', 'portfolio', 'roadmap') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/source_kind', 'code', 'invalid', 'message', 'Source kind is funding, capacity, schedule or simulation.'))));
  END IF;
  IF char_length(sid) NOT BETWEEN 1 AND 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/source_id', 'code', 'invalid', 'message', 'A source id of 1 to 200 characters.'))));
  END IF;
  INSERT INTO public.pmo_scenario_refs (scenario_id, source_kind, source_id, created_by)
  VALUES (p_scenario_id, p_source_kind, sid, public.app_actor())
  ON CONFLICT (scenario_id, source_kind, source_id) DO NOTHING;
  PERFORM public.log_audit_write('scenario_link', 'pmo_scenario', p_scenario_id::text, NULL,
    jsonb_build_object('source_kind', p_source_kind, 'source_id', sid), btrim(p_reason), NULL, NULL);
  RETURN public.pmo_scenario_json(p_scenario_id);
END $$;

-- Move a scenario draft -> active -> archived. Archived is terminal.
CREATE OR REPLACE FUNCTION public.pmo_scenario_set_status(p_scenario_id uuid, p_status text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE s public.pmo_scenarios%ROWTYPE;
BEGIN
  PERFORM public.pmo_baseline_scope(true);
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'required', 'message', 'A reason of at least 3 characters.'))));
  END IF;
  SELECT * INTO s FROM public.pmo_scenarios WHERE id = p_scenario_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_status NOT IN ('active', 'archived') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'Status is active or archived.'))));
  END IF;
  IF s.status = 'archived' THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'An archived scenario does not move.')); END IF;
  IF s.status = 'draft' AND p_status = 'archived' THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'A draft scenario is activated before it is archived.'));
  END IF;
  UPDATE public.pmo_scenarios SET status = p_status, archived_at = CASE WHEN p_status = 'archived' THEN now() ELSE archived_at END WHERE id = p_scenario_id;
  PERFORM public.log_audit_write('scenario_set_status', 'pmo_scenario', p_scenario_id::text,
    jsonb_build_object('status', s.status), jsonb_build_object('status', p_status), btrim(p_reason), NULL, NULL);
  RETURN public.pmo_scenario_json(p_scenario_id);
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_scenarios, public.pmo_scenario_refs TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_scenarios, public.pmo_scenario_refs TO pmis_reset_owner;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_scenarios_json()', 'pmo_scenario_json(uuid)', 'pmo_scenario_create(text,text,text,text)',
    'pmo_scenario_link(uuid,text,text,text)', 'pmo_scenario_set_status(uuid,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_scenarios_json(), public.pmo_scenario_json(uuid), public.pmo_scenario_create(text, text, text, text),
      public.pmo_scenario_link(uuid, text, text, text), public.pmo_scenario_set_status(uuid, text, text) TO pmis_app;
    GRANT SELECT ON public.pmo_scenarios, public.pmo_scenario_refs TO pmis_app;
    -- Revoke from both app roles in one statement (sham_app is granted directly).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.pmo_scenarios, public.pmo_scenario_refs FROM %s',
        (SELECT string_agg(rolname, ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
    END IF;
  END IF;
END $$;

-- Data reset coverage (0152): scenarios and their refs belong to the sites part, like the
-- baselines they will hang from. data_reset_plan() is patched in place and idempotently; the
-- delete order of data_reset_core lists every table once (refs before scenarios).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_scenarios''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the sites delete list anchor was not found'; END IF;
    def := replace(def, anchor, anchor || chr(10) || '    (''pmo_scenarios'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_scenario_refs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''),');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position('pmo_scenario_refs' IN def) = 0 AND position(marker IN def) > 0 THEN
      EXECUTE replace(def, marker, '''pmo_scenario_refs'', ''pmo_scenarios'', ' || marker);
    END IF;
  END LOOP;
END $$;
