-- 202701012100_feat02_site_interventions (FEAT-02): a site passes through delivery several times
-- over its life. site_interventions is the independent intervention model
-- (owner decision 2026-12-31): one row per rollout with its own scenario,
-- discipline, project, programme, workflow version, dates and baseline.
-- Settings sites.interventions: one open intervention per discipline by
-- default, configurable (max_open_per_discipline / allow_multiple...).
-- Mirror: db/sql/202701012100_feat02_site_interventions.sql (byte-identical).
-- Renamed from 202701011416_feat02_site_interventions (content changed after a push under that name; earlier names 202701011202 and 202701010101): content changed after a push under the old name
-- (ARC-05 checksum guard). Re-application after the old name converges:
-- policies are dropped and recreated, stale grants revoked, functions
-- replaced, and seed inserts keep their original source stamp.
SELECT set_config('app.region_ids','*',true);

CREATE TABLE IF NOT EXISTS public.site_interventions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id) ON DELETE RESTRICT,
  seq_no int NOT NULL CHECK (seq_no >= 1),
  discipline text NOT NULL DEFAULT 'other'
    CHECK (discipline IN ('civil','power','rf','transmission','core','it','other')),
  project_id uuid, programme_id uuid,
  scenario text NOT NULL DEFAULT 'new_build'
    CHECK (scenario IN ('new_build','expansion','hot_swap','cold_swap','relocation','upgrade')),
  workflow_version_id uuid, reason text, trigger_ref text,
  status text NOT NULL DEFAULT 'open'
    CHECK (status IN ('planned','open','on_air','handed_over','closed','cancelled')),
  planned_start date, planned_finish date, actual_start date, actual_finish date,
  baseline_version int NOT NULL DEFAULT 1 CHECK (baseline_version >= 1),
  opened_by uuid, closed_by uuid, closed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (site_id, seq_no),
  CHECK (planned_finish IS NULL OR planned_start IS NULL OR planned_finish >= planned_start),
  CHECK (actual_finish IS NULL OR actual_start IS NULL OR actual_finish >= actual_start));
CREATE INDEX IF NOT EXISTS site_interventions_site ON public.site_interventions (site_id, seq_no);
CREATE INDEX IF NOT EXISTS site_interventions_open
  ON public.site_interventions (site_id, discipline) WHERE status IN ('planned','open','on_air');

-- One seq_no=1 intervention per existing site; the site row stays the view
-- of the active intervention so existing screens keep working.
INSERT INTO public.site_interventions (site_id, seq_no, discipline, scenario, status, reason)
SELECT s.id, 1, 'other',
  CASE WHEN s.delivery_scenario::text ILIKE '%hot%' THEN 'hot_swap'
       WHEN s.delivery_scenario::text ILIKE '%cold%' THEN 'cold_swap'
       WHEN s.delivery_scenario::text ILIKE '%expansion%' THEN 'expansion'
       WHEN s.delivery_scenario::text ILIKE '%relocation%' THEN 'relocation'
       ELSE 'new_build' END,
  'open', 'Initial rollout backfilled by FEAT-02'
FROM public.sites s
ON CONFLICT (site_id, seq_no) DO NOTHING;

-- Child rows gain their intervention; backfilled to seq 1. The task unique
-- key moves from (site_id, task_def_id) to (intervention_id, task_def_id)
-- so a second rollout gets its own task grid without touching the first.
DO $$ DECLARE t text; c text;
BEGIN
  FOREACH t IN ARRAY ARRAY['task_instances','site_gate_state','site_gate_events',
      'register_records','document_slots','snags'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS intervention_id uuid '
        'REFERENCES public.site_interventions(id) ON DELETE SET NULL', t);
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema='public' AND table_name=t AND column_name='site_id') THEN
        EXECUTE format('UPDATE public.%I x SET intervention_id = i.id '
          'FROM public.site_interventions i WHERE i.site_id = x.site_id AND i.seq_no = 1 '
          'AND x.intervention_id IS NULL', t);
      END IF;
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (intervention_id)',
        t || '_intervention_idx', t);
    END IF;
  END LOOP;
  IF to_regclass('public.task_instances') IS NOT NULL THEN
    SELECT conname INTO c FROM pg_constraint
     WHERE conrelid = 'public.task_instances'::regclass AND contype = 'u'
       AND pg_get_constraintdef(oid) ILIKE '%(site_id, task_def_id)%' LIMIT 1;
    IF c IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.task_instances DROP CONSTRAINT %I', c);
    END IF;
    -- Deferrable so a site merge can swap two rows' interventions in one
    -- statement; NULL intervention rows stay exempt, as with a partial index.
    EXECUTE 'DROP INDEX IF EXISTS public.task_instances_intervention_task_key';
    IF NOT EXISTS (SELECT 1 FROM pg_constraint
                    WHERE conrelid = 'public.task_instances'::regclass
                      AND conname = 'task_instances_intervention_task_key') THEN
      EXECUTE 'ALTER TABLE public.task_instances ADD CONSTRAINT '
        'task_instances_intervention_task_key UNIQUE (intervention_id, task_def_id) '
        'DEFERRABLE INITIALLY IMMEDIATE';
    END IF;
  END IF;
  IF to_regclass('public.site_gate_state') IS NOT NULL THEN
    EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS site_gate_state_intervention_gate_key '
      'ON public.site_gate_state (intervention_id, gate_code) WHERE intervention_id IS NOT NULL';
  END IF;
END $$;

ALTER TABLE public.site_interventions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.site_interventions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS site_interventions_definer ON public.site_interventions;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'site_interventions' AND policyname = 'site_interventions_definer') THEN
    CREATE POLICY site_interventions_definer ON public.site_interventions TO sham_definer
      USING (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND EXISTS (SELECT 1 FROM public.sites st WHERE st.id = site_interventions.site_id
            AND ((public.wf_actor_regions('sites', 'view') IS NULL
                   OR st.region_id = ANY (public.wf_actor_regions('sites', 'view')))
              OR (public.wf_actor_regions('sites', 'edit') IS NULL
                   OR st.region_id = ANY (public.wf_actor_regions('sites', 'edit')))))))
      WITH CHECK (public.app_is_system_job()
        OR (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
          AND EXISTS (SELECT 1 FROM public.sites st WHERE st.id = site_interventions.site_id
            AND (public.wf_actor_regions('sites', 'edit') IS NULL
                   OR st.region_id = ANY (public.wf_actor_regions('sites', 'edit'))))));
  END IF;
END $$;
REVOKE ALL ON public.site_interventions FROM PUBLIC;
DROP POLICY IF EXISTS site_interventions_app_select ON public.site_interventions;
-- V14-02: the API service resolves an intervention's site/project before a
-- transition through this scoped read only (identity columns, sites
-- view/edit in the site region, never a portal account); every other
-- column and every write stays behind the definer doors below.
DO $$ DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT SELECT (id, site_id, project_id, seq_no, discipline, scenario, status) '
        'ON public.site_interventions TO %I', r);
    END IF;
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'site_interventions' AND policyname = 'site_interventions_app_select') THEN
    CREATE POLICY site_interventions_app_select ON public.site_interventions
      FOR SELECT TO sham_app, pmis_app
      USING (public.app_actor() IS NOT NULL AND NOT public.portal_member_of(public.app_actor())
        AND EXISTS (SELECT 1 FROM public.sites st WHERE st.id = site_interventions.site_id
          AND ((public.wf_actor_regions('sites', 'view') IS NULL
                 OR st.region_id = ANY (public.wf_actor_regions('sites', 'view')))
            OR (public.wf_actor_regions('sites', 'edit') IS NULL
                 OR st.region_id = ANY (public.wf_actor_regions('sites', 'edit'))))));
  END IF;
END $$;


INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('sites.interventions', '{"enabled": true, "max_open_per_discipline": 1, "allow_multiple_open_per_discipline": false, "disciplines": ["civil", "power", "rf", "transmission", "core", "it", "other"], "scenarios": ["new_build", "expansion", "hot_swap", "cold_swap", "relocation", "upgrade"], "require_reason": true, "require_planned_dates": true, "on_air_counts_active_only": true, "close_requires_actual_finish": true, "seq_starts_at": 1}'::jsonb, 'Site interventions: independent rollout model; one open intervention per discipline by default, configurable maximum, disciplines and scenarios.', now())
ON CONFLICT (key) DO NOTHING;
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at,
   scopes, validation, editor, audit_policy, consumers) VALUES
  ('sites.interventions','sites','object','{"enabled": true, "max_open_per_discipline": 1, "allow_multiple_open_per_discipline": false, "disciplines": ["civil", "power", "rf", "transmission", "core", "it", "other"], "scenarios": ["new_build", "expansion", "hot_swap", "cold_swap", "relocation", "upgrade"], "require_reason": true, "require_planned_dates": true, "on_air_counts_active_only": true, "close_requires_actual_finish": true, "seq_starts_at": 1}'::jsonb,'admin_save_setting','/admin/settings/sites/interventions',
   'Site interventions: independent rollout model; one open intervention per discipline by default, configurable maximum, disciplines and scenarios.','202701010101 FEAT-02',now(),ARRAY['global'],
   '{"required_keys":["enabled", "max_open_per_discipline", "allow_multiple_open_per_discipline", "disciplines", "scenarios"]}'::jsonb,
   '{"control":"json","section":"/admin/settings/sites/interventions","label_en":"Site interventions","label_ar":"تدخلات المواقع","order":40}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/sites","en":"Sites","ar":"المواقع"},{"surface":"api","route":"/sites","en":"Sites","ar":"المواقع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
CREATE OR REPLACE FUNCTION public.setting_sites_interventions() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'sites.interventions'), '{"enabled": true, "max_open_per_discipline": 1, "allow_multiple_open_per_discipline": false, "disciplines": ["civil", "power", "rf", "transmission", "core", "it", "other"], "scenarios": ["new_build", "expansion", "hot_swap", "cold_swap", "relocation", "upgrade"], "require_reason": true, "require_planned_dates": true, "on_air_counts_active_only": true, "close_requires_actual_finish": true, "seq_starts_at": 1}'::jsonb)
$$;


-- V14-02: the one authorization door of FEAT-02. A signed job passes; an
-- actor needs the named sites action in the site's own region (tuple-bound
-- wf_actor_regions, so a grant in another region or on another module never
-- counts), the site's project and any named project inside their project
-- scope, and never a contractors/vendors portal account.
CREATE OR REPLACE FUNCTION public.site_intervention_require(
  p_site uuid, p_action text, p_project uuid DEFAULT NULL) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_region int; v_project uuid; v_regs int[];
BEGIN
  IF public.app_is_system_job() THEN RETURN; END IF;
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'an authenticated actor or a signed job is required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.portal_member_of(public.app_actor()) THEN
    RAISE EXCEPTION 'a contractors/vendors portal account cannot use site interventions'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT region_id, project_id INTO v_region, v_project
    FROM public.sites WHERE id = p_site;
  IF v_region IS NULL THEN
    RAISE EXCEPTION 'site not found' USING ERRCODE = 'P0001';
  END IF;
  v_regs := public.wf_actor_regions('sites', p_action::"PermissionAction");
  IF v_regs IS NOT NULL AND NOT (v_region = ANY (v_regs)) THEN
    RAISE EXCEPTION 'sites % permission in the site region is required', p_action
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF v_project IS NOT NULL AND NOT public.app_assignment_project_visible(
       v_project, 'sites', p_action::"PermissionAction") THEN
    RAISE EXCEPTION 'the site project is outside your project scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project IS NOT NULL AND NOT public.app_assignment_project_visible(
       p_project, 'sites', p_action::"PermissionAction") THEN
    RAISE EXCEPTION 'the named project is outside your project scope'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.site_interventions_json(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites view in the site region/project scope, or a signed job.
BEGIN
  PERFORM public.site_intervention_require(p_site, 'view');
  RETURN jsonb_build_object('site_id', p_site, 'settings', public.setting_sites_interventions(),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(i) ORDER BY i.seq_no)
      FROM public.site_interventions i WHERE i.site_id = p_site), '[]'::jsonb),
    'open_count', (SELECT count(*) FROM public.site_interventions
      WHERE site_id = p_site AND status IN ('planned','open','on_air')),
    'on_air_count', (SELECT count(*) FROM public.site_interventions
      WHERE site_id = p_site AND status = 'on_air'));
END $$;

CREATE OR REPLACE FUNCTION public.site_intervention_open(p_site uuid, p jsonb, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites edit in the site region/project scope (or signed job) + reason; settings cap per discipline.
DECLARE v_cfg jsonb := public.setting_sites_interventions();
  v_disc text := coalesce(nullif(p ->> 'discipline',''), 'other');
  v_max int; v_open int; v_id uuid; v_seq int;
BEGIN
  PERFORM public.site_intervention_require(
    p_site, 'edit', nullif(p ->> 'project_id','')::uuid);
  PERFORM public.calc_require_reason(p_reason);
  IF NOT coalesce((v_cfg ->> 'enabled')::boolean, true) THEN
    RAISE EXCEPTION 'site interventions are disabled in Settings (sites.interventions)'
      USING ERRCODE = 'P0001';
  END IF;
  IF NOT (v_cfg -> 'disciplines' @> to_jsonb(v_disc)) THEN
    RAISE EXCEPTION 'discipline % is not enabled in Settings', v_disc USING ERRCODE = 'P0001';
  END IF;
  IF NOT (v_cfg -> 'scenarios' @> to_jsonb(coalesce(nullif(p ->> 'scenario',''),'new_build'))) THEN
    RAISE EXCEPTION 'scenario is not enabled in Settings' USING ERRCODE = 'P0001';
  END IF;
  IF coalesce((v_cfg ->> 'require_planned_dates')::boolean, true)
     AND (nullif(p ->> 'planned_start','') IS NULL OR nullif(p ->> 'planned_finish','') IS NULL) THEN
    RAISE EXCEPTION 'planned_start and planned_finish are required by Settings'
      USING ERRCODE = 'P0001';
  END IF;
  v_max := CASE WHEN coalesce((v_cfg ->> 'allow_multiple_open_per_discipline')::boolean, false)
                THEN greatest(coalesce((v_cfg ->> 'max_open_per_discipline')::int, 1), 1)
                ELSE 1 END;
  SELECT count(*) INTO v_open FROM public.site_interventions
   WHERE site_id = p_site AND discipline = v_disc AND status IN ('planned','open','on_air');
  IF v_open >= v_max THEN
    RAISE EXCEPTION 'site already has % open intervention(s) for discipline % (Settings maximum %)',
      v_open, v_disc, v_max USING ERRCODE = 'P0001';
  END IF;
  SELECT coalesce(max(seq_no),0) + 1 INTO v_seq FROM public.site_interventions WHERE site_id = p_site;
  INSERT INTO public.site_interventions
    (site_id, seq_no, discipline, project_id, programme_id, scenario, workflow_version_id,
     reason, trigger_ref, status, planned_start, planned_finish, baseline_version, opened_by)
  VALUES (p_site, v_seq, v_disc, nullif(p ->> 'project_id','')::uuid,
    nullif(p ->> 'programme_id','')::uuid,
    coalesce(nullif(p ->> 'scenario',''),'new_build'),
    nullif(p ->> 'workflow_version_id','')::uuid, p_reason, nullif(p ->> 'trigger_ref',''),
    coalesce(nullif(p ->> 'status',''),'open'),
    nullif(p ->> 'planned_start','')::date, nullif(p ->> 'planned_finish','')::date,
    coalesce((p ->> 'baseline_version')::int, 1), public.app_actor())
  RETURNING id INTO v_id;
  RETURN (SELECT to_jsonb(i) FROM public.site_interventions i WHERE i.id = v_id);
END $$;

CREATE OR REPLACE FUNCTION public.site_intervention_transition(p_id uuid, p_status text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: sites edit in the intervention site region/project scope (or signed job) + reason; closed rows are immutable.
DECLARE v_cfg jsonb := public.setting_sites_interventions(); v_cur text;
  v_site uuid; v_project uuid;
BEGIN
  SELECT site_id, project_id, status INTO v_site, v_project, v_cur
    FROM public.site_interventions WHERE id = p_id FOR UPDATE;
  IF v_cur IS NULL THEN RAISE EXCEPTION 'intervention not found' USING ERRCODE = 'P0001'; END IF;
  PERFORM public.site_intervention_require(v_site, 'edit', v_project);
  PERFORM public.calc_require_reason(p_reason);
  IF v_cur IN ('closed','cancelled') THEN
    RAISE EXCEPTION 'a % intervention cannot change status; its dates and PAC stay as recorded', v_cur
      USING ERRCODE = 'P0001';
  END IF;
  IF p_status NOT IN ('planned','open','on_air','handed_over','closed','cancelled') THEN
    RAISE EXCEPTION 'unknown intervention status %', p_status USING ERRCODE = 'P0001';
  END IF;
  UPDATE public.site_interventions SET status = p_status, updated_at = now(),
    actual_start = CASE WHEN p_status IN ('open','on_air') AND actual_start IS NULL
                        THEN current_date ELSE actual_start END,
    actual_finish = CASE WHEN p_status IN ('handed_over','closed')
                          AND coalesce((v_cfg ->> 'close_requires_actual_finish')::boolean, true)
                         THEN coalesce(actual_finish, current_date) ELSE actual_finish END,
    closed_by = CASE WHEN p_status IN ('closed','cancelled') THEN public.app_actor() ELSE closed_by END,
    closed_at = CASE WHEN p_status IN ('closed','cancelled') THEN now() ELSE closed_at END
   WHERE id = p_id;
  RETURN (SELECT to_jsonb(i) FROM public.site_interventions i WHERE i.id = p_id);
END $$;

DO $$ DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY['site_interventions_json(uuid)','site_intervention_open(uuid,jsonb,text)','site_intervention_transition(uuid,text,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['setting_sites_interventions()','site_intervention_require(uuid,text,uuid)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
    END IF;
  END LOOP;
END $$;


-- Project isolation (9432 pattern): restrictive policy on every new
-- RLS table with a uuid site_id, so multi-project isolation narrows
-- these rows exactly like the tables 9432 covered.
DO $$ BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'site_interventions' AND policyname = 'project_isolation') THEN
    CREATE POLICY project_isolation ON public.site_interventions AS RESTRICTIVE FOR ALL TO sham_app, pmis_app, sham_definer
      USING (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))
      WITH CHECK (NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id));
  END IF;
END $$;

-- Site merge (0823) after FEAT-02: the task unique key moved from
-- (site_id, task_def_id) to (intervention_id, task_def_id) above, so
-- admin_merge_sites must no longer defer the dropped constraint (that
-- raised and the merge answered 500), and rows that move between the
-- two sites are repointed at the receiving site's seq-1 intervention.
-- Patched in place like 0935/9342, idempotent; grants are column-level
-- (intervention_id only) plus a merge-gated read of the identity columns.
DO $$ DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['task_instances','register_records','document_slots','snags'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('GRANT UPDATE (intervention_id) ON public.%I TO pmis_definer', t);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    EXECUTE 'GRANT SELECT (id, site_id, seq_no) ON public.site_interventions TO pmis_definer';
  END IF;
END $$;
DROP POLICY IF EXISTS site_interventions_merge_definer ON public.site_interventions;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer')
     AND to_regprocedure('public.merge_allowed()') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
       AND tablename = 'site_interventions' AND policyname = 'site_interventions_merge_definer') THEN
    CREATE POLICY site_interventions_merge_definer ON public.site_interventions
      FOR SELECT TO pmis_definer USING (public.merge_allowed());
  END IF;
END $$;
DO $$
DECLARE def text; hits int;
  anchor text := '  UPDATE public.sites SET is_active = false, merged_into_site_id = p_keep';
  repoint text := $rp$  SET CONSTRAINTS public.task_instances_intervention_task_key DEFERRED;
  UPDATE public.task_instances SET intervention_id = CASE WHEN site_id = p_keep THEN (SELECT id FROM public.site_interventions WHERE site_id = p_keep AND seq_no = 1) ELSE (SELECT id FROM public.site_interventions WHERE site_id = p_dup AND seq_no = 1) END WHERE (site_id = p_keep AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_dup)) OR (site_id = p_dup AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_keep));
  SET CONSTRAINTS public.task_instances_intervention_task_key IMMEDIATE;
  UPDATE public.register_records SET intervention_id = (SELECT id FROM public.site_interventions WHERE site_id = p_keep AND seq_no = 1) WHERE site_id = p_keep AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_dup);
  UPDATE public.register_records SET intervention_id = (SELECT id FROM public.site_interventions WHERE site_id = p_dup AND seq_no = 1) WHERE site_id = p_dup AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_keep);
  UPDATE public.document_slots SET intervention_id = (SELECT id FROM public.site_interventions WHERE site_id = p_keep AND seq_no = 1) WHERE site_id = p_keep AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_dup);
  UPDATE public.document_slots SET intervention_id = (SELECT id FROM public.site_interventions WHERE site_id = p_dup AND seq_no = 1) WHERE site_id = p_dup AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_keep);
  UPDATE public.snags SET intervention_id = (SELECT id FROM public.site_interventions WHERE site_id = p_keep AND seq_no = 1) WHERE site_id = p_keep AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_dup);
  UPDATE public.snags SET intervention_id = (SELECT id FROM public.site_interventions WHERE site_id = p_dup AND seq_no = 1) WHERE site_id = p_dup AND intervention_id IN (SELECT id FROM public.site_interventions WHERE site_id = p_keep);
$rp$;
BEGIN
  IF to_regprocedure('public.admin_merge_sites(uuid,uuid,text,jsonb)') IS NOT NULL THEN
    def := pg_get_functiondef('public.admin_merge_sites(uuid,uuid,text,jsonb)'::regprocedure);
    IF position('task_instances_site_id_task_def_id_key' IN def) > 0 THEN
      def := replace(def, 'SET CONSTRAINTS public.task_instances_site_id_task_def_id_key, public.baseline_entries_version_id_site_id_milestone_code_key DEFERRED;',
                          'SET CONSTRAINTS public.baseline_entries_version_id_site_id_milestone_code_key DEFERRED;');
      def := replace(def, 'SET CONSTRAINTS public.task_instances_site_id_task_def_id_key, public.baseline_entries_version_id_site_id_milestone_code_key IMMEDIATE;',
                          'SET CONSTRAINTS public.baseline_entries_version_id_site_id_milestone_code_key IMMEDIATE;');
      IF position('task_instances_site_id_task_def_id_key' IN def) > 0 THEN
        RAISE EXCEPTION 'admin_merge_sites: dropped task constraint still referenced after FEAT-02 patch';
      END IF;
      EXECUTE def;
      def := pg_get_functiondef('public.admin_merge_sites(uuid,uuid,text,jsonb)'::regprocedure);
    END IF;
    IF position('seq_no = 1) WHERE site_id = p_keep AND intervention_id IN' IN def) = 0 THEN
      hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
      IF hits <> 1 THEN RAISE EXCEPTION 'admin_merge_sites: expected one hide-duplicate anchor, found %', hits; END IF;
      def := replace(def, anchor, repoint || anchor);
      EXECUTE def;
    END IF;
  END IF;
END $$;

-- Data-reset classification (cat_reset_table rows + reset-role rights;
-- mirrored in docs/ops/data-reset.md). Keep/log only: data_reset_core
-- still reads its delete order from stored text, so a delete row here
-- would need a catalogue-patch exception; these records are kept by a
-- reset until the core reads delete order from cat_reset_table.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('site_interventions', 'keep', NULL, NULL, 0, NULL,
      'FEAT-02 site intervention history: kept by a reset until data_reset_core reads delete order from cat_reset_table (no catalogue-patch exception).');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.site_interventions TO sham_reset_owner'; END IF; END $$;
