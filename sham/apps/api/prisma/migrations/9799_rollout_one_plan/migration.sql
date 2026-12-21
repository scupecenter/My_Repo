-- 9799_rollout_one_plan: ISDP-01 Rollout Plan / One Plan (carrier #3916; #3873 WBS merged, consumed).
-- Mirror: db/sql/9799_rollout_one_plan.sql (kept byte-identical to prisma/migrations/9799_rollout_one_plan/migration.sql).
--
-- WHAT. One versioned network-planning import per project: a plan document (file/API/manual/AI draft)
-- is staged with a source hash, previewed as a Diff against the live sites, activity templates
-- (task_definitions of each site's workflow), existing task_instances and pmo_wbs_nodes, approved by a
-- decider who is not its creator, then applied idempotently: every matched line ensures exactly one
-- task_instance (unique site+task_def, the one site-task engine) and one WBS node (unique live
-- site+code, the one WBS engine from #3873/9648) and links both back to the line. Re-import is a new
-- version of the same plan code with its own Diff; approved work (task state approved) is never
-- touched, dates of unfinished work move only when the settings allow it, and nothing is deleted.
-- Lines carry typed links: project, site, activity template, PLC stage code, WBS code/parent,
-- milestone, sequence + predecessors, resource/material/quality/safety references, contractor and
-- assignee user ids, and an optional source document id on the plan.
-- SETTINGS. One document 'pmo.rollout' (OFF by default) plus scoped overrides at portfolio, project
-- and site-type level (rollout_setting_overrides); effective settings merge system -> portfolio ->
-- project -> site type, later layers win, and a layer can only tighten the safety switches
-- (never_touch_done, ai draft_only, separation_of_duties stay true once true above).
-- PERMISSIONS (no new permission key, the 9648 convention): view = dashboard view, region scoped;
-- execute (import/preview/apply) = the existing overrides.reassign administer grant, region scoped;
-- approve = a decider named by pmo_governance_route(project, 'pmo_rollout') or a System Admin, never
-- the creator while separation is on; configure = admin.settings edit with reason + If-Match.
-- AUTOMATION/NOTIFICATIONS. One trigger on plan status writes one transactional-outbox row per event
-- (unique occurrence_key, so loops and replays cannot duplicate); the approve/apply doors emit that
-- event once through pmo_automation_emit (new kind rollout_plan_applied / rollout_plan_approved in
-- the one registry, 9672) and notify_emit (kind pmo_rollout_plan) to project members and System
-- Admins, actor excluded. AI/Ask creates drafts only (source_kind ai_draft): it never approves,
-- applies, sends or changes evidence; a human reviews the Diff and decides.
-- RESET. Plans, lines and events are project data (delete, sites part, children first); scoped
-- setting overrides are configuration (keep).
-- NUMBER. 9799 so the official lexicographic migration order runs this after its dependencies
-- (9639 settings registry, 9643 projects, 9648 WBS, 9672 automation, 9674 governance route,
-- 9677 deep merge, 9796 late binding); the contract version is 0.15.12227.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.rollout_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES public.projects(id),
  code text NOT NULL CHECK (code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$'),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 1 AND 200),
  name_ar text CHECK (name_ar IS NULL OR char_length(name_ar) <= 200),
  version_no integer NOT NULL CHECK (version_no >= 1),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','previewed','approved','applied','rejected','superseded')),
  source_kind text NOT NULL DEFAULT 'file' CHECK (source_kind IN ('file','api','manual','ai_draft')),
  source_name text CHECK (source_name IS NULL OR char_length(source_name) <= 300),
  source_hash text CHECK (source_hash IS NULL OR source_hash ~ '^[0-9a-f]{64}$'),
  document_id uuid,
  idempotency_key text NOT NULL CHECK (char_length(idempotency_key) BETWEEN 8 AND 200),
  diff jsonb NOT NULL DEFAULT '{}'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  ai_rationale jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id),
  approved_by uuid REFERENCES public.users(id),
  approved_at timestamptz,
  applied_by uuid REFERENCES public.users(id),
  applied_at timestamptz,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, code, version_no),
  UNIQUE (idempotency_key)
);
CREATE INDEX IF NOT EXISTS rollout_plans_project_status ON public.rollout_plans (project_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.rollout_plan_lines (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.rollout_plans(id) ON DELETE CASCADE,
  line_no integer NOT NULL CHECK (line_no >= 1),
  site_id uuid REFERENCES public.sites(id),
  site_code text NOT NULL CHECK (char_length(btrim(site_code)) BETWEEN 1 AND 80),
  activity_code text NOT NULL CHECK (activity_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,59}$'),
  activity_name_en text CHECK (activity_name_en IS NULL OR char_length(activity_name_en) <= 200),
  activity_name_ar text CHECK (activity_name_ar IS NULL OR char_length(activity_name_ar) <= 200),
  wbs_code text CHECK (wbs_code IS NULL OR wbs_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  parent_wbs_code text CHECK (parent_wbs_code IS NULL OR parent_wbs_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  milestone_code text CHECK (milestone_code IS NULL OR char_length(btrim(milestone_code)) BETWEEN 1 AND 60),
  plc_stage_code text CHECK (plc_stage_code IS NULL OR plc_stage_code ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  planned_start date,
  planned_finish date,
  duration_days integer NOT NULL DEFAULT 1 CHECK (duration_days BETWEEN 1 AND 3650),
  effort_days integer NOT NULL DEFAULT 0 CHECK (effort_days BETWEEN 0 AND 36500),
  skill_code text CHECK (skill_code IS NULL OR char_length(skill_code) <= 60),
  sequence_no integer CHECK (sequence_no IS NULL OR sequence_no >= 0),
  predecessor_activity_codes jsonb NOT NULL DEFAULT '[]'::jsonb,
  resource_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  material_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  quality_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  safety_refs jsonb NOT NULL DEFAULT '[]'::jsonb,
  contractor_id uuid,
  assignee_user_id uuid REFERENCES public.users(id),
  match_status text NOT NULL DEFAULT 'pending' CHECK (match_status IN ('pending','matched','unmatched_site','unmatched_activity','duplicate','invalid')),
  diff_action text NOT NULL DEFAULT 'pending' CHECK (diff_action IN ('pending','create','update','unchanged','skip_done','conflict','error')),
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  generated_task_id uuid REFERENCES public.task_instances(id),
  generated_wbs_node_id uuid REFERENCES public.pmo_wbs_nodes(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (plan_id, line_no),
  CHECK (planned_finish IS NULL OR planned_start IS NULL OR planned_finish >= planned_start)
);
CREATE INDEX IF NOT EXISTS rollout_plan_lines_plan ON public.rollout_plan_lines (plan_id, diff_action);
CREATE INDEX IF NOT EXISTS rollout_plan_lines_site ON public.rollout_plan_lines (site_id) WHERE site_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.rollout_plan_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  plan_id uuid NOT NULL REFERENCES public.rollout_plans(id) ON DELETE CASCADE,
  event_kind text NOT NULL CHECK (event_kind IN ('rollout_plan_previewed','rollout_plan_approved','rollout_plan_applied','rollout_plan_rejected')),
  occurrence_key text NOT NULL UNIQUE,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  notified_at timestamptz,
  created_by uuid REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rollout_plan_events_plan ON public.rollout_plan_events (plan_id, created_at);

CREATE TABLE IF NOT EXISTS public.rollout_setting_overrides (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_kind text NOT NULL CHECK (scope_kind IN ('portfolio','project','site_type')),
  scope_id uuid,
  site_type text CHECK (site_type IS NULL OR char_length(btrim(site_type)) BETWEEN 1 AND 80),
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((scope_kind IN ('portfolio','project') AND scope_id IS NOT NULL AND site_type IS NULL)
      OR (scope_kind = 'site_type' AND scope_id IS NULL AND site_type IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS rollout_setting_overrides_scope_id
  ON public.rollout_setting_overrides (scope_kind, scope_id) WHERE scope_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS rollout_setting_overrides_site_type
  ON public.rollout_setting_overrides (site_type) WHERE scope_kind = 'site_type';

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rollout_plans','rollout_plan_lines','rollout_plan_events','rollout_setting_overrides'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_select ON public.%I FOR SELECT USING (true)', t);
    EXECUTE format('DROP TRIGGER IF EXISTS a_wf_backstop ON public.%I', t);
    EXECUTE format('CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.wf_backstop()', t);
  END LOOP;
END $$;

-- The one settings document, OFF by default; every switch that gates behaviour starts safe.
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.rollout',
  '{"version":1,"enabled":false,"import":{"max_lines":5000,"require_source_hash":true,"allow_unmatched_sites":false,"duplicate_policy":"reject"},"generation":{"create_task_instances":true,"create_wbs_nodes":true,"require_wbs_enabled":true,"update_planned_dates":true,"never_touch_done":true,"hide_removed_lines":false},"approval":{"require_approval":true,"separation_of_duties":true,"ai_draft_requires_human":true},"notifications":{"notify_on_preview":true,"notify_on_approved":true,"notify_on_applied":true,"notify_project_members":true,"notify_system_admins":true},"ai":{"enabled":false,"draft_only":true},"dashboard":{"show_in_pmo":true},"retention":{"keep_versions":20}}'::jsonb,
  'Rollout Plan / One Plan settings (ISDP-01, migration 9799): network-planning import, preview Diff, approval, idempotent site-task and WBS generation. Off by default.',
  now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('pmo.rollout', 'pmo', 'object',
   '{"version":1,"enabled":false,"import":{"max_lines":5000,"require_source_hash":true,"allow_unmatched_sites":false,"duplicate_policy":"reject"},"generation":{"create_task_instances":true,"create_wbs_nodes":true,"require_wbs_enabled":true,"update_planned_dates":true,"never_touch_done":true,"hide_removed_lines":false},"approval":{"require_approval":true,"separation_of_duties":true,"ai_draft_requires_human":true},"notifications":{"notify_on_preview":true,"notify_on_approved":true,"notify_on_applied":true,"notify_project_members":true,"notify_system_admins":true},"ai":{"enabled":false,"draft_only":true},"dashboard":{"show_in_pmo":true},"retention":{"keep_versions":20}}'::jsonb,
   'admin_save_rollout_settings', '/settings/data/rollout-plan',
   'Rollout Plan / One Plan settings (ISDP-01, migration 9799). Off by default; scoped overrides at portfolio/project/site-type level merge over this document and can only tighten safety switches.',
   'rollout one plan (9799): key seeded by this migration, declared with its complete seed default', now(), ARRAY['global'],
   '{"required_keys":["version","enabled","import","generation","approval","notifications","ai","dashboard","retention"]}'::jsonb,
   '{"control":"json","section":"data/rollout-plan","label_en":"Rollout plan settings","label_ar":"إعدادات خطة الإطلاق","order":103}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/data/rollout-plan","en":"Rollout plan settings screen","ar":"شاشة إعدادات خطة الإطلاق"},{"surface":"web","route":"/pmo","en":"PMO rollout panel","ar":"لوحة خطة الإطلاق في مكتب إدارة المشاريع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION public.rollout_settings_defaults() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT '{"version":1,"enabled":false,"import":{"max_lines":5000,"require_source_hash":true,"allow_unmatched_sites":false,"duplicate_policy":"reject"},"generation":{"create_task_instances":true,"create_wbs_nodes":true,"require_wbs_enabled":true,"update_planned_dates":true,"never_touch_done":true,"hide_removed_lines":false},"approval":{"require_approval":true,"separation_of_duties":true,"ai_draft_requires_human":true},"notifications":{"notify_on_preview":true,"notify_on_approved":true,"notify_on_applied":true,"notify_project_members":true,"notify_system_admins":true},"ai":{"enabled":false,"draft_only":true},"dashboard":{"show_in_pmo":true},"retention":{"keep_versions":20}}'::jsonb
$$;

CREATE OR REPLACE FUNCTION public.rollout_settings_json() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'settings', coalesce((SELECT value FROM public.settings WHERE key = 'pmo.rollout'), public.rollout_settings_defaults()),
    'version', coalesce((SELECT (value ->> 'version')::int FROM public.settings WHERE key = 'pmo.rollout'), 1),
    'updated_at', (SELECT updated_at FROM public.settings WHERE key = 'pmo.rollout'))
$$;

CREATE OR REPLACE FUNCTION public.rollout_settings_validate(p jsonb) RETURNS void
LANGUAGE plpgsql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; k text;
BEGIN
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/','code','invalid','message','Settings must be an object.'))));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p) LOOP
    IF k NOT IN ('enabled','import','generation','approval','notifications','ai','dashboard','retention') THEN
      errs := errs || jsonb_build_object('path','/' || k,'code','unknown','message','Unknown rollout setting.');
    END IF;
  END LOOP;
  IF p ? 'enabled' AND jsonb_typeof(p -> 'enabled') <> 'boolean' THEN
    errs := errs || jsonb_build_object('path','/enabled','code','invalid','message','enabled is a boolean.');
  END IF;
  IF p #>> '{import,max_lines}' IS NOT NULL AND p #>> '{import,max_lines}' !~ '^[0-9]+$' THEN
    errs := errs || jsonb_build_object('path','/import/max_lines','code','invalid','message','max_lines is a whole number.');
  ELSIF (p #>> '{import,max_lines}')::int NOT BETWEEN 1 AND 50000 THEN
    errs := errs || jsonb_build_object('path','/import/max_lines','code','out_of_range','message','max_lines is 1 to 50000.');
  END IF;
  IF p #>> '{import,duplicate_policy}' IS NOT NULL AND p #>> '{import,duplicate_policy}' NOT IN ('reject','skip') THEN
    errs := errs || jsonb_build_object('path','/import/duplicate_policy','code','invalid','message','duplicate_policy is reject or skip.');
  END IF;
  IF p #>> '{retention,keep_versions}' IS NOT NULL
     AND (p #>> '{retention,keep_versions}' !~ '^[0-9]+$' OR (p #>> '{retention,keep_versions}')::int NOT BETWEEN 1 AND 200) THEN
    errs := errs || jsonb_build_object('path','/retention/keep_versions','code','out_of_range','message','keep_versions is 1 to 200.');
  END IF;
  -- Safety switches are tighten-only everywhere: they can never be switched off in any layer.
  IF p #>> '{generation,never_touch_done}' = 'false' OR p #>> '{ai,draft_only}' = 'false'
     OR p #>> '{approval,ai_draft_requires_human}' = 'false' THEN
    errs := errs || jsonb_build_object('path','/','code','invalid',
      'message','never_touch_done, ai draft_only and ai_draft_requires_human are safety switches and stay on.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs));
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_rollout_settings(p_settings jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE why text := nullif(btrim(coalesce(p_reason, '')), ''); cur jsonb; nxt jsonb;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  PERFORM public.rollout_settings_validate(p_settings);
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.rollout' FOR UPDATE;
  IF cur IS NULL THEN
    cur := public.rollout_settings_defaults();
    INSERT INTO public.settings (key, value, description, updated_at)
    VALUES ('pmo.rollout', cur, 'Rollout Plan / One Plan settings (9799).', now()) ON CONFLICT (key) DO NOTHING;
    SELECT value INTO cur FROM public.settings WHERE key = 'pmo.rollout' FOR UPDATE;
  END IF;
  IF p_version IS NOT NULL AND p_version <> coalesce((cur ->> 'version')::int, 1) THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object(
      'detail','The settings changed since you read them. Reload and try again.',
      'current_version', coalesce((cur ->> 'version')::int, 1)));
  END IF;
  nxt := public.pmo_path_deep_merge(cur, p_settings);
  nxt := jsonb_set(nxt, '{version}', to_jsonb(coalesce((cur ->> 'version')::int, 1) + 1));
  UPDATE public.settings SET value = nxt, updated_at = now() WHERE key = 'pmo.rollout';
  PERFORM public.log_audit_write('admin_save_rollout_settings', 'settings', 'pmo.rollout', cur, nxt, why);
  RETURN jsonb_build_object('settings', nxt, 'version', (nxt ->> 'version')::int);
END $$;

-- Effective settings for one project (and optionally one site type): system -> portfolio -> project
-- -> site type. A scoped override can narrow behaviour but the safety switches are forced back on.
CREATE OR REPLACE FUNCTION public.rollout_effective_settings(p_project uuid, p_site_type text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE doc jsonb := coalesce((SELECT value FROM public.settings WHERE key = 'pmo.rollout'), public.rollout_settings_defaults());
  ov jsonb; portfolio uuid;
BEGIN
  IF p_project IS NOT NULL AND to_regclass('public.pmo_portfolio_projects') IS NOT NULL THEN
    SELECT portfolio_id INTO portfolio FROM public.pmo_portfolio_projects WHERE project_id = p_project;
  END IF;
  IF portfolio IS NOT NULL THEN
    SELECT settings INTO ov FROM public.rollout_setting_overrides WHERE scope_kind = 'portfolio' AND scope_id = portfolio;
    IF ov IS NOT NULL THEN doc := public.pmo_path_deep_merge(doc, ov); END IF;
  END IF;
  IF p_project IS NOT NULL THEN
    SELECT settings INTO ov FROM public.rollout_setting_overrides WHERE scope_kind = 'project' AND scope_id = p_project;
    IF ov IS NOT NULL THEN doc := public.pmo_path_deep_merge(doc, ov); END IF;
  END IF;
  IF nullif(btrim(coalesce(p_site_type, '')), '') IS NOT NULL THEN
    SELECT settings INTO ov FROM public.rollout_setting_overrides WHERE scope_kind = 'site_type' AND site_type = btrim(p_site_type);
    IF ov IS NOT NULL THEN doc := public.pmo_path_deep_merge(doc, ov); END IF;
  END IF;
  doc := jsonb_set(doc, '{generation,never_touch_done}', 'true'::jsonb);
  doc := jsonb_set(doc, '{ai,draft_only}', 'true'::jsonb);
  doc := jsonb_set(doc, '{approval,ai_draft_requires_human}', 'true'::jsonb);
  RETURN doc;
END $$;

CREATE OR REPLACE FUNCTION public.rollout_override_save(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); kind text := p_body ->> 'scope_kind';
  sid uuid := nullif(p_body ->> 'scope_id', '')::uuid; stype text := nullif(btrim(coalesce(p_body ->> 'site_type','')), '');
  cfg jsonb := coalesce(p_body -> 'settings', '{}'::jsonb); why text := nullif(btrim(coalesce(p_body ->> 'reason','')), '');
  rid uuid; ver int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(why);
  PERFORM public.rollout_settings_validate(cfg);
  IF kind NOT IN ('portfolio','project','site_type') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/scope_kind','code','invalid','message','scope_kind is portfolio, project or site_type.'))));
  END IF;
  IF kind IN ('portfolio','project') AND sid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/scope_id','code','required','message','scope_id is required for portfolio and project scopes.'))));
  END IF;
  IF kind = 'site_type' AND stype IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/site_type','code','required','message','site_type is required for the site_type scope.'))));
  END IF;
  IF kind = 'site_type' THEN
    INSERT INTO public.rollout_setting_overrides (scope_kind, scope_id, site_type, settings, reason, updated_by)
    VALUES (kind, NULL, stype, cfg, why, actor)
    ON CONFLICT (site_type) WHERE scope_kind = 'site_type'
    DO UPDATE SET settings = EXCLUDED.settings, reason = EXCLUDED.reason, updated_by = actor,
                  row_version = public.rollout_setting_overrides.row_version + 1, updated_at = now()
    RETURNING id, row_version INTO rid, ver;
  ELSE
    INSERT INTO public.rollout_setting_overrides (scope_kind, scope_id, site_type, settings, reason, updated_by)
    VALUES (kind, sid, NULL, cfg, why, actor)
    ON CONFLICT (scope_kind, scope_id) WHERE scope_id IS NOT NULL
    DO UPDATE SET settings = EXCLUDED.settings, reason = EXCLUDED.reason, updated_by = actor,
                  row_version = public.rollout_setting_overrides.row_version + 1, updated_at = now()
    RETURNING id, row_version INTO rid, ver;
  END IF;
  PERFORM public.log_audit_write('rollout_override_save', 'rollout_setting_override', rid::text, NULL,
    jsonb_build_object('scope_kind', kind, 'scope_id', sid, 'site_type', stype, 'settings', cfg), why);
  RETURN jsonb_build_object('id', rid, 'scope_kind', kind, 'scope_id', sid, 'site_type', stype, 'version', ver);
END $$;

-- Scope helpers: view is dashboard-view region scoped; execute is the WBS write grant, region scoped.
CREATE OR REPLACE FUNCTION public.rollout_scope(p_write boolean) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; doc jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  doc := coalesce((SELECT value FROM public.settings WHERE key = 'pmo.rollout'), public.rollout_settings_defaults());
  IF NOT coalesce((doc ->> 'enabled')::boolean, false) THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('overrides.reassign', 'administer');
    IF regs IS NOT NULL AND cardinality(regs) = 0 THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object(
        'detail','Only a lead (the reassign grant) or a System Admin imports or applies a rollout plan.'));
    END IF;
    RETURN regs;
  END IF;
  regs := public.wf_actor_regions('dashboard', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN regs;
END $$;

CREATE OR REPLACE FUNCTION public.rollout_plan_json(p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; p public.rollout_plans%ROWTYPE; lines jsonb; events jsonb;
BEGIN
  regs := public.rollout_scope(false);
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF regs IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.sites s WHERE s.project_id = p.project_id AND s.region_id = ANY (regs)) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(l) ORDER BY l.line_no), '[]'::jsonb) INTO lines
    FROM public.rollout_plan_lines l WHERE l.plan_id = p.id;
  SELECT coalesce(jsonb_agg(to_jsonb(e) ORDER BY e.created_at), '[]'::jsonb) INTO events
    FROM public.rollout_plan_events e WHERE e.plan_id = p.id;
  RETURN to_jsonb(p) || jsonb_build_object('lines', lines, 'events', events,
    'effective_settings', public.rollout_effective_settings(p.project_id, NULL));
END $$;

CREATE OR REPLACE FUNCTION public.rollout_plans_json(p_project uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  regs := public.rollout_scope(false);
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at DESC) FROM (
      SELECT p.* FROM public.rollout_plans p
      WHERE (p_project IS NULL OR p.project_id = p_project)
        AND (regs IS NULL OR EXISTS (SELECT 1 FROM public.sites s
              WHERE s.project_id = p.project_id AND s.region_id = ANY (regs)))
      ORDER BY p.created_at DESC LIMIT 200) x), '[]'::jsonb));
END $$;

-- Stage one import (or AI draft). Lines are stored verbatim; matching happens in preview, so the
-- staged version is the exact document that was received, hash included. Idempotent on the key:
-- the same key returns the same plan and stages nothing twice.
CREATE OR REPLACE FUNCTION public.rollout_plan_import(p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; doc jsonb; pid uuid; plan_id uuid; vno int;
  line jsonb; n int := 0; existing public.rollout_plans%ROWTYPE; kind text := coalesce(p_body ->> 'source_kind', 'file');
BEGIN
  regs := public.rollout_scope(true);
  pid := nullif(p_body ->> 'project_id', '')::uuid;
  IF pid IS NULL OR NOT EXISTS (SELECT 1 FROM public.projects WHERE id = pid) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/project_id','code','invalid','message','project_id must name an existing project.'))));
  END IF;
  doc := public.rollout_effective_settings(pid, NULL);
  IF kind = 'ai_draft' AND NOT coalesce((doc #>> '{ai,enabled}')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail','AI rollout drafts are off in the rollout settings.'));
  END IF;
  IF coalesce((doc #>> '{import,require_source_hash}')::boolean, true)
     AND coalesce(p_body ->> 'source_hash', '') !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/source_hash','code','invalid','message','source_hash is the sha-256 of the received document, 64 lowercase hex characters.'))));
  END IF;
  IF jsonb_typeof(p_body -> 'lines') <> 'array' OR jsonb_array_length(p_body -> 'lines') < 1
     OR jsonb_array_length(p_body -> 'lines') > coalesce((doc #>> '{import,max_lines}')::int, 5000) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/lines','code','out_of_range','message','lines is 1 to the configured import maximum.'))));
  END IF;
  SELECT * INTO existing FROM public.rollout_plans WHERE idempotency_key = p_body ->> 'idempotency_key';
  IF FOUND THEN
    RETURN jsonb_build_object('id', existing.id, 'code', existing.code, 'version_no', existing.version_no,
      'status', existing.status, 'idempotent_replay', true);
  END IF;
  SELECT coalesce(max(version_no), 0) + 1 INTO vno FROM public.rollout_plans
   WHERE project_id = pid AND code = p_body ->> 'code';
  INSERT INTO public.rollout_plans (project_id, code, name_en, name_ar, version_no, source_kind,
      source_name, source_hash, document_id, idempotency_key, ai_rationale, created_by)
  VALUES (pid, p_body ->> 'code', p_body ->> 'name_en', nullif(p_body ->> 'name_ar',''), vno, kind,
      nullif(p_body ->> 'source_name',''), nullif(p_body ->> 'source_hash',''),
      nullif(p_body ->> 'document_id','')::uuid, p_body ->> 'idempotency_key',
      CASE WHEN kind = 'ai_draft' THEN coalesce(p_body -> 'ai_rationale', '{}'::jsonb) ELSE NULL END, actor)
  RETURNING id INTO plan_id;
  FOR line IN SELECT value FROM jsonb_array_elements(p_body -> 'lines') LOOP
    n := n + 1;
    INSERT INTO public.rollout_plan_lines (plan_id, line_no, site_code, activity_code, activity_name_en,
        activity_name_ar, wbs_code, parent_wbs_code, milestone_code, plc_stage_code, planned_start,
        planned_finish, duration_days, effort_days, skill_code, sequence_no, predecessor_activity_codes,
        resource_refs, material_refs, quality_refs, safety_refs, contractor_id, assignee_user_id)
    VALUES (plan_id, n, line ->> 'site_code', line ->> 'activity_code',
        nullif(line ->> 'activity_name_en',''), nullif(line ->> 'activity_name_ar',''),
        nullif(line ->> 'wbs_code',''), nullif(line ->> 'parent_wbs_code',''),
        nullif(line ->> 'milestone_code',''), nullif(line ->> 'plc_stage_code',''),
        nullif(line ->> 'planned_start','')::date, nullif(line ->> 'planned_finish','')::date,
        coalesce((line ->> 'duration_days')::int, 1), coalesce((line ->> 'effort_days')::int, 0),
        nullif(line ->> 'skill_code',''), nullif(line ->> 'sequence_no','')::int,
        coalesce(line -> 'predecessor_activity_codes', '[]'::jsonb),
        coalesce(line -> 'resource_refs', '[]'::jsonb), coalesce(line -> 'material_refs', '[]'::jsonb),
        coalesce(line -> 'quality_refs', '[]'::jsonb), coalesce(line -> 'safety_refs', '[]'::jsonb),
        nullif(line ->> 'contractor_id','')::uuid, nullif(line ->> 'assignee_user_id','')::uuid);
  END LOOP;
  PERFORM public.log_audit_write('rollout_plan_import', 'rollout_plan', plan_id::text, NULL,
    jsonb_build_object('project_id', pid, 'code', p_body ->> 'code', 'version_no', vno,
      'source_kind', kind, 'lines', n), nullif(btrim(coalesce(p_body ->> 'reason','')), ''));
  RETURN jsonb_build_object('id', plan_id, 'code', p_body ->> 'code', 'version_no', vno,
    'status', 'draft', 'lines', n, 'idempotent_replay', false);
END $$;

-- Preview: match every line to its site (inside the project and the caller's regions) and to the
-- activity template of that site's workflow, then classify the Diff against the live task and WBS
-- node. Nothing is generated here; the Diff is stored on the plan for the approver.
CREATE OR REPLACE FUNCTION public.rollout_plan_preview(p_plan uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE regs int[]; p public.rollout_plans%ROWTYPE; doc jsonb; l public.rollout_plan_lines%ROWTYPE;
  s public.sites%ROWTYPE; td record; ti public.task_instances%ROWTYPE; wn public.pmo_wbs_nodes%ROWTYPE;
  errs jsonb; action text; counts jsonb;
BEGIN
  regs := public.rollout_scope(true);
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p.status NOT IN ('draft','previewed') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail','Only a draft or previewed plan can be previewed.'));
  END IF;
  doc := public.rollout_effective_settings(p.project_id, NULL);
  FOR l IN SELECT * FROM public.rollout_plan_lines WHERE plan_id = p.id ORDER BY line_no LOOP
    errs := '[]'::jsonb; action := 'create';
    SELECT * INTO s FROM public.sites WHERE site_code = l.site_code AND is_active
      AND overall_status IS DISTINCT FROM 'cancelled';
    IF NOT FOUND THEN
      UPDATE public.rollout_plan_lines SET site_id = NULL, match_status = 'unmatched_site',
        diff_action = 'error', errors = jsonb_build_array(jsonb_build_object(
          'code','unmatched_site','message','No active site carries this site_code.')), updated_at = now()
      WHERE id = l.id; CONTINUE;
    END IF;
    IF s.project_id IS DISTINCT FROM p.project_id THEN
      errs := errs || jsonb_build_object('code','site_not_in_project',
        'message','The site belongs to another project (or none); link it to this project first.');
    END IF;
    IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN
      errs := errs || jsonb_build_object('code','site_out_of_scope',
        'message','The site is outside the regions you may execute in.');
    END IF;
    IF (SELECT count(*) FROM public.rollout_plan_lines x WHERE x.plan_id = p.id
          AND x.site_code = l.site_code AND x.activity_code = l.activity_code) > 1 THEN
      errs := errs || jsonb_build_object('code','duplicate_line',
        'message','This site and activity appear more than once in the plan.');
    END IF;
    SELECT td2.id, td2.code, td2.name_en, td2.name_ar, st.code AS stage_code INTO td
      FROM public.task_definitions td2 JOIN public.stage_definitions st ON st.id = td2.stage_id
     WHERE td2.workflow_id = s.workflow_version_id AND td2.code = l.activity_code AND td2.is_active;
    IF td.id IS NULL THEN
      UPDATE public.rollout_plan_lines SET site_id = s.id, match_status = 'unmatched_activity',
        diff_action = 'error', errors = errs || jsonb_build_object('code','unmatched_activity',
          'message','No active activity template with this code in the site workflow.'), updated_at = now()
      WHERE id = l.id; CONTINUE;
    END IF;
    IF l.plc_stage_code IS NOT NULL AND l.plc_stage_code <> td.stage_code THEN
      errs := errs || jsonb_build_object('code','plc_stage_mismatch',
        'message','plc_stage_code does not match the stage of the activity template.');
    END IF;
    SELECT * INTO ti FROM public.task_instances WHERE site_id = s.id AND task_def_id = td.id;
    SELECT * INTO wn FROM public.pmo_wbs_nodes WHERE site_id = s.id AND removed_at IS NULL
      AND code = coalesce(l.wbs_code, l.activity_code);
    IF ti.id IS NOT NULL AND ti.state = 'approved' THEN
      action := 'skip_done';
    ELSIF ti.id IS NOT NULL AND ti.state IN ('na','skipped') THEN
      action := 'conflict';
      errs := errs || jsonb_build_object('code','task_not_applicable',
        'message','The live task is marked not applicable or skipped; resolve it before applying.');
    ELSIF ti.id IS NULL AND wn.id IS NULL THEN
      action := 'create';
    ELSIF ti.planned_start IS DISTINCT FROM l.planned_start
       OR ti.planned_date IS DISTINCT FROM l.planned_finish
       OR wn.planned_start IS DISTINCT FROM l.planned_start
       OR wn.duration_days IS DISTINCT FROM l.duration_days THEN
      action := 'update';
    ELSE
      action := 'unchanged';
    END IF;
    IF jsonb_array_length(errs) > 0 AND action NOT IN ('skip_done','conflict') THEN action := 'error'; END IF;
    UPDATE public.rollout_plan_lines SET site_id = s.id,
      match_status = CASE WHEN action = 'error' THEN 'invalid' ELSE 'matched' END,
      diff_action = action, errors = errs,
      generated_task_id = ti.id, generated_wbs_node_id = wn.id, updated_at = now()
    WHERE id = l.id;
  END LOOP;
  SELECT jsonb_build_object(
      'lines', count(*),
      'create', count(*) FILTER (WHERE diff_action = 'create'),
      'update', count(*) FILTER (WHERE diff_action = 'update'),
      'unchanged', count(*) FILTER (WHERE diff_action = 'unchanged'),
      'skip_done', count(*) FILTER (WHERE diff_action = 'skip_done'),
      'conflict', count(*) FILTER (WHERE diff_action = 'conflict'),
      'error', count(*) FILTER (WHERE diff_action = 'error'),
      'sites', count(DISTINCT site_id))
    INTO counts FROM public.rollout_plan_lines WHERE plan_id = p.id;
  UPDATE public.rollout_plans SET status = 'previewed', diff = counts, summary = counts,
    row_version = row_version + 1, updated_at = now() WHERE id = p.id;
  PERFORM public.log_audit_write('rollout_plan_preview', 'rollout_plan', p.id::text, NULL, counts, NULL);
  RETURN jsonb_build_object('id', p.id, 'status', 'previewed', 'diff', counts);
END $$;

-- Recipients for one plan event: project members and/or System Admins per settings, actor excluded.
CREATE OR REPLACE FUNCTION public.rollout_recipients(p_plan public.rollout_plans) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE doc jsonb := public.rollout_effective_settings(p_plan.project_id, NULL); recips uuid[] := '{}'::uuid[];
BEGIN
  IF coalesce((doc #>> '{notifications,notify_project_members}')::boolean, true)
     AND to_regclass('public.project_members') IS NOT NULL THEN
    SELECT coalesce(array_agg(DISTINCT user_id), '{}'::uuid[]) INTO recips
      FROM public.project_members WHERE project_id = p_plan.project_id;
  END IF;
  IF coalesce((doc #>> '{notifications,notify_system_admins}')::boolean, true) THEN
    SELECT recips || coalesce(array_agg(x.uid), '{}'::uuid[]) INTO recips FROM public.notify_admin_ids() AS x(uid);
  END IF;
  SELECT coalesce(array_agg(DISTINCT x), '{}'::uuid[]) INTO recips
    FROM unnest(recips) AS x WHERE x IS DISTINCT FROM public.app_actor();
  RETURN recips;
END $$;

-- Emit one outbox event exactly once: automation registry first (its fire claim dedupes), then the
-- central notification door. A replay finds notified_at set and does nothing.
CREATE OR REPLACE FUNCTION public.rollout_emit_event(p_plan_id uuid, p_event_kind text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.rollout_plans%ROWTYPE; ev public.rollout_plan_events%ROWTYPE; doc jsonb;
  recips uuid[]; auto jsonb := '{}'::jsonb; notified int := 0; title text; body text;
BEGIN
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan_id;
  IF NOT FOUND THEN RETURN jsonb_build_object('status','not_found'); END IF;
  SELECT * INTO ev FROM public.rollout_plan_events
   WHERE plan_id = p.id AND event_kind = p_event_kind ORDER BY created_at DESC LIMIT 1;
  IF NOT FOUND OR ev.notified_at IS NOT NULL THEN
    RETURN jsonb_build_object('status','already_emitted','event', p_event_kind);
  END IF;
  doc := public.rollout_effective_settings(p.project_id, NULL);
  IF (p_event_kind = 'rollout_plan_previewed' AND NOT coalesce((doc #>> '{notifications,notify_on_preview}')::boolean, true))
     OR (p_event_kind = 'rollout_plan_approved' AND NOT coalesce((doc #>> '{notifications,notify_on_approved}')::boolean, true))
     OR (p_event_kind = 'rollout_plan_applied' AND NOT coalesce((doc #>> '{notifications,notify_on_applied}')::boolean, true)) THEN
    UPDATE public.rollout_plan_events SET notified_at = now() WHERE id = ev.id;
    RETURN jsonb_build_object('status','notifications_off','event', p_event_kind);
  END IF;
  recips := public.rollout_recipients(p);
  IF p_event_kind IN ('rollout_plan_approved','rollout_plan_applied')
     AND to_regproc('public.pmo_automation_emit(text,jsonb)') IS NOT NULL THEN
    BEGIN
      auto := public.pmo_automation_emit(p_event_kind, jsonb_build_object(
        'subject_id', p.id, 'project_id', p.project_id, 'occurrence_key', ev.occurrence_key,
        'recipient_ids', coalesce(to_jsonb(recips), '[]'::jsonb)));
    EXCEPTION WHEN OTHERS THEN auto := jsonb_build_object('error', left(SQLERRM, 300));
    END;
  END IF;
  title := left('Rollout plan ' || p.code || ' v' || p.version_no || ': ' || replace(p_event_kind, 'rollout_plan_', ''), 200);
  body := left('Rollout plan ' || p.code || ' version ' || p.version_no || ' for project ' || p.project_id::text
    || ' is now ' || p.status || '. Diff: ' || p.diff::text, 2000);
  IF coalesce(cardinality(recips), 0) > 0 THEN
    notified := public.notify_emit(recips, 'pmo_rollout_plan', title, body, '/pmo', NULL, NULL,
      'pmo', 'title_window', interval '1 day');
  END IF;
  UPDATE public.rollout_plan_events SET notified_at = now() WHERE id = ev.id;
  RETURN jsonb_build_object('status','emitted','event', p_event_kind, 'notified', notified, 'automation', auto);
END $$;

-- Approve or reject a previewed plan. The decider comes from the one governance route; the creator
-- never approves their own plan while separation is on (always for AI drafts).
CREATE OR REPLACE FUNCTION public.rollout_plan_decide(p_plan uuid, p_body jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); p public.rollout_plans%ROWTYPE; doc jsonb;
  decision text := p_body ->> 'decision'; route jsonb; deciders jsonb; is_admin boolean := false;
BEGIN
  PERFORM public.rollout_scope(false);
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p.status <> 'previewed' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','Only a previewed plan can be approved or rejected; preview it first so the Diff is on record.'));
  END IF;
  IF decision NOT IN ('approved','rejected') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/decision','code','invalid','message','decision is approved or rejected.'))));
  END IF;
  PERFORM public.calc_require_reason(p_body ->> 'reason');
  doc := public.rollout_effective_settings(p.project_id, NULL);
  IF actor = p.created_by AND (coalesce((doc #>> '{approval,separation_of_duties}')::boolean, true)
     OR p.source_kind = 'ai_draft') THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object(
      'detail','The creator of a rollout plan never approves it; another decider reviews the Diff.'));
  END IF;
  IF to_regproc('public.app_actor_is_system_admin()') IS NOT NULL THEN
    EXECUTE 'SELECT public.app_actor_is_system_admin()' INTO is_admin;
  END IF;
  IF NOT is_admin THEN
    route := public.pmo_governance_route('project', p.project_id, 'pmo_rollout');
    deciders := coalesce(route -> 'deciders', '[]'::jsonb);
    IF NOT (deciders @> to_jsonb(actor)) THEN
      PERFORM public.wf_err('action_forbidden', jsonb_build_object(
        'detail','You are not a decider for this project under the current PMO type.'));
    END IF;
  END IF;
  IF decision = 'approved' AND coalesce((p.diff ->> 'error')::int, 0) > 0
     AND NOT coalesce((doc #>> '{import,allow_unmatched_sites}')::boolean, false) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path','/diff','code','invalid',
        'message','The preview has error lines; fix the document or allow unmatched lines in the settings.'))));
  END IF;
  UPDATE public.rollout_plans SET status = decision,
    approved_by = CASE WHEN decision = 'approved' THEN actor ELSE approved_by END,
    approved_at = CASE WHEN decision = 'approved' THEN now() ELSE approved_at END,
    row_version = row_version + 1, updated_at = now() WHERE id = p.id;
  PERFORM public.log_audit_write('rollout_plan_' || decision, 'rollout_plan', p.id::text,
    jsonb_build_object('status', p.status), jsonb_build_object('status', decision, 'diff', p.diff),
    btrim(p_body ->> 'reason'));
  RETURN jsonb_build_object('id', p.id, 'status', decision,
    'emit', public.rollout_emit_event(p.id, 'rollout_plan_' || decision));
END $$;

-- Apply an approved plan (or a previewed one when approval is switched off): ensure the task and the
-- WBS node of every matched line, link them, and never touch approved work. Idempotent: applying an
-- applied plan returns its stored summary and generates nothing twice.
CREATE OR REPLACE FUNCTION public.rollout_plan_apply(p_plan uuid, p_body jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; p public.rollout_plans%ROWTYPE; doc jsonb;
  l public.rollout_plan_lines%ROWTYPE; s public.sites%ROWTYPE; td record;
  ti public.task_instances%ROWTYPE; wn public.pmo_wbs_nodes%ROWTYPE; parent_id uuid;
  created_tasks int := 0; created_nodes int := 0; updated int := 0; skipped int := 0; errors int := 0;
  dep text; from_node uuid; to_node uuid; summary jsonb;
BEGIN
  regs := public.rollout_scope(true);
  SELECT * INTO p FROM public.rollout_plans WHERE id = p_plan FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p.status = 'applied' THEN
    RETURN jsonb_build_object('id', p.id, 'status', 'applied', 'summary', p.summary, 'idempotent_replay', true);
  END IF;
  doc := public.rollout_effective_settings(p.project_id, NULL);
  IF coalesce((doc #>> '{approval,require_approval}')::boolean, true) AND p.status <> 'approved' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','The plan must be approved before it is applied.'));
  END IF;
  IF p.status NOT IN ('approved','previewed') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','Only an approved (or, with approval off, previewed) plan can be applied.'));
  END IF;
  IF coalesce((doc #>> '{generation,create_wbs_nodes}')::boolean, true)
     AND coalesce((doc #>> '{generation,require_wbs_enabled}')::boolean, true)
     AND to_regproc('public.pmo_wbs_enabled()') IS NOT NULL AND NOT public.pmo_wbs_enabled() THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object(
      'detail','WBS is off (ui.features pmo_wbs); enable it or switch require_wbs_enabled off in the rollout settings.'));
  END IF;
  FOR l IN SELECT * FROM public.rollout_plan_lines WHERE plan_id = p.id ORDER BY line_no LOOP
    IF l.diff_action IN ('error','conflict') OR l.site_id IS NULL THEN errors := errors + 1; CONTINUE; END IF;
    IF l.diff_action = 'skip_done' THEN skipped := skipped + 1; CONTINUE; END IF;
    SELECT * INTO s FROM public.sites WHERE id = l.site_id;
    IF regs IS NOT NULL AND NOT (s.region_id = ANY (regs)) THEN errors := errors + 1; CONTINUE; END IF;
    SELECT td2.id, td2.approval_levels, st.approval_levels AS stage_levels INTO td
      FROM public.task_definitions td2 JOIN public.stage_definitions st ON st.id = td2.stage_id
     WHERE td2.workflow_id = s.workflow_version_id AND td2.code = l.activity_code AND td2.is_active;
    IF td.id IS NULL THEN errors := errors + 1; CONTINUE; END IF;
    -- The one site-task engine: ensure exactly one task_instance for this site and template.
    SELECT * INTO ti FROM public.task_instances WHERE site_id = s.id AND task_def_id = td.id FOR UPDATE;
    IF coalesce((doc #>> '{generation,create_task_instances}')::boolean, true) THEN
      IF ti.id IS NULL THEN
        INSERT INTO public.task_instances (site_id, region_id, task_def_id, state, levels_required,
            planned_start, planned_date, baseline_date, updated_at)
        VALUES (s.id, s.region_id, td.id, 'locked', coalesce(td.approval_levels, td.stage_levels),
            l.planned_start, l.planned_finish, l.planned_finish, now())
        ON CONFLICT (site_id, task_def_id) DO NOTHING RETURNING * INTO ti;
        IF ti.id IS NULL THEN
          SELECT * INTO ti FROM public.task_instances WHERE site_id = s.id AND task_def_id = td.id;
        ELSE
          created_tasks := created_tasks + 1;
        END IF;
      ELSIF ti.state <> 'approved' AND coalesce((doc #>> '{generation,update_planned_dates}')::boolean, true) THEN
        UPDATE public.task_instances SET planned_start = coalesce(l.planned_start, planned_start),
          planned_date = coalesce(l.planned_finish, planned_date), updated_at = now(),
          version = version + 1 WHERE id = ti.id RETURNING * INTO ti;
        updated := updated + 1;
      END IF;
    END IF;
    -- The one WBS engine: ensure exactly one live node for this site and code.
    SELECT * INTO wn FROM public.pmo_wbs_nodes WHERE site_id = s.id AND removed_at IS NULL
      AND code = coalesce(l.wbs_code, l.activity_code) FOR UPDATE;
    IF coalesce((doc #>> '{generation,create_wbs_nodes}')::boolean, true) THEN
      parent_id := NULL;
      IF l.parent_wbs_code IS NOT NULL THEN
        SELECT id INTO parent_id FROM public.pmo_wbs_nodes WHERE site_id = s.id
          AND removed_at IS NULL AND code = l.parent_wbs_code;
      END IF;
      IF wn.id IS NULL THEN
        INSERT INTO public.pmo_wbs_nodes (site_id, parent_id, code, name, name_ar, milestone_code,
            planned_start, planned_finish, duration_days, effort_days, skill_code, status,
            created_by, updated_by)
        VALUES (s.id, parent_id, coalesce(l.wbs_code, l.activity_code),
            coalesce(l.activity_name_en, l.activity_code), l.activity_name_ar, l.milestone_code,
            l.planned_start, l.planned_finish, l.duration_days, l.effort_days, l.skill_code,
            'planned', actor, actor)
        ON CONFLICT (site_id, code) WHERE removed_at IS NULL DO NOTHING
        RETURNING * INTO wn;
        IF wn.id IS NULL THEN
          SELECT * INTO wn FROM public.pmo_wbs_nodes WHERE site_id = s.id AND removed_at IS NULL
            AND code = coalesce(l.wbs_code, l.activity_code);
        ELSE
          created_nodes := created_nodes + 1;
        END IF;
      ELSIF wn.status <> 'done' AND coalesce((doc #>> '{generation,update_planned_dates}')::boolean, true) THEN
        UPDATE public.pmo_wbs_nodes SET parent_id = coalesce(parent_id, parent_id),
          planned_start = coalesce(l.planned_start, planned_start),
          planned_finish = coalesce(l.planned_finish, planned_finish),
          duration_days = l.duration_days, effort_days = l.effort_days,
          milestone_code = coalesce(l.milestone_code, milestone_code),
          version = version + 1, updated_by = actor, updated_at = now()
        WHERE id = wn.id RETURNING * INTO wn;
      END IF;
    END IF;
    UPDATE public.rollout_plan_lines SET generated_task_id = ti.id, generated_wbs_node_id = wn.id,
      updated_at = now() WHERE id = l.id;
  END LOOP;
  -- Sequence: predecessor activity codes become WBS dependencies (FS) inside the same site.
  FOR l IN SELECT * FROM public.rollout_plan_lines WHERE plan_id = p.id
             AND generated_wbs_node_id IS NOT NULL
             AND jsonb_array_length(predecessor_activity_codes) > 0 LOOP
    to_node := l.generated_wbs_node_id;
    FOR dep IN SELECT value FROM jsonb_array_elements_text(l.predecessor_activity_codes) LOOP
      SELECT generated_wbs_node_id INTO from_node FROM public.rollout_plan_lines
       WHERE plan_id = p.id AND site_id = l.site_id AND activity_code = dep
         AND generated_wbs_node_id IS NOT NULL LIMIT 1;
      IF from_node IS NOT NULL AND from_node <> to_node THEN
        INSERT INTO public.pmo_wbs_dependencies (from_node_id, to_node_id, kind, lag_days, created_by, updated_by)
        VALUES (from_node, to_node, 'FS', 0, actor, actor)
        ON CONFLICT DO NOTHING;
      END IF;
    END LOOP;
  END LOOP;
  summary := jsonb_build_object('created_tasks', created_tasks, 'created_wbs_nodes', created_nodes,
    'updated', updated, 'skip_done', skipped, 'errors', errors, 'diff', p.diff);
  UPDATE public.rollout_plans SET status = 'applied', summary = summary,
    applied_by = actor, applied_at = now(), row_version = row_version + 1, updated_at = now()
  WHERE id = p.id;
  -- Older applied versions of the same plan code are superseded, never deleted.
  UPDATE public.rollout_plans SET status = 'superseded', updated_at = now()
   WHERE project_id = p.project_id AND code = p.code AND id <> p.id AND status = 'applied';
  PERFORM public.log_audit_write('rollout_plan_apply', 'rollout_plan', p.id::text,
    jsonb_build_object('status', p.status), summary, nullif(btrim(coalesce(p_body ->> 'reason','')), ''));
  RETURN jsonb_build_object('id', p.id, 'status', 'applied', 'summary', summary,
    'idempotent_replay', false, 'emit', public.rollout_emit_event(p.id, 'rollout_plan_applied'));
END $$;

-- Dashboard / Report Center read: live counts only, region scoped, no hand-written numbers.
CREATE OR REPLACE FUNCTION public.rollout_metrics(p_project uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  regs := public.rollout_scope(false);
  RETURN jsonb_build_object(
    'plans_by_status', coalesce((SELECT jsonb_object_agg(status, n) FROM (
      SELECT p.status, count(*) AS n FROM public.rollout_plans p
      WHERE (p_project IS NULL OR p.project_id = p_project)
        AND (regs IS NULL OR EXISTS (SELECT 1 FROM public.sites s
              WHERE s.project_id = p.project_id AND s.region_id = ANY (regs)))
      GROUP BY p.status) s), '{}'::jsonb),
    'lines', (SELECT count(*) FROM public.rollout_plan_lines l
      JOIN public.rollout_plans p ON p.id = l.plan_id
      WHERE p_project IS NULL OR p.project_id = p_project),
    'generated_tasks', (SELECT count(*) FROM public.rollout_plan_lines l
      JOIN public.rollout_plans p ON p.id = l.plan_id
      WHERE l.generated_task_id IS NOT NULL AND (p_project IS NULL OR p.project_id = p_project)),
    'generated_wbs_nodes', (SELECT count(*) FROM public.rollout_plan_lines l
      JOIN public.rollout_plans p ON p.id = l.plan_id
      WHERE l.generated_wbs_node_id IS NOT NULL AND (p_project IS NULL OR p.project_id = p_project)),
    'error_lines', (SELECT count(*) FROM public.rollout_plan_lines l
      JOIN public.rollout_plans p ON p.id = l.plan_id
      WHERE l.diff_action = 'error' AND (p_project IS NULL OR p.project_id = p_project)),
    'measured_at', now());
END $$;

-- The one trigger: a status change writes exactly one outbox row for that event. The unique
-- occurrence_key makes replays and loops no-ops; notification itself happens in the doors above.
CREATE OR REPLACE FUNCTION public.rollout_plan_event_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE kind text;
BEGIN
  kind := CASE NEW.status
    WHEN 'previewed' THEN 'rollout_plan_previewed'
    WHEN 'approved' THEN 'rollout_plan_approved'
    WHEN 'applied' THEN 'rollout_plan_applied'
    WHEN 'rejected' THEN 'rollout_plan_rejected'
    ELSE NULL END;
  IF kind IS NOT NULL AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.rollout_plan_events (plan_id, event_kind, occurrence_key, payload, created_by)
    VALUES (NEW.id, kind, kind || ':' || NEW.id::text || ':v' || NEW.version_no,
      jsonb_build_object('project_id', NEW.project_id, 'code', NEW.code, 'version_no', NEW.version_no,
        'status', NEW.status, 'diff', NEW.diff), public.app_actor())
    ON CONFLICT (occurrence_key) DO NOTHING;
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS rollout_plan_event_trg ON public.rollout_plans;
CREATE TRIGGER rollout_plan_event_trg AFTER UPDATE OF status ON public.rollout_plans
  FOR EACH ROW EXECUTE FUNCTION public.rollout_plan_event_trg();

-- The automation registry (9672) learns the two rollout kinds; the registry stays the one engine.
CREATE OR REPLACE FUNCTION public.pmo_automation_kinds() RETURNS jsonb
LANGUAGE sql IMMUTABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('kind', 'gate_decided', 'name_en', 'Gate decided', 'name_ar', 'صدر قرار بوابة',
      'event', 'gate_decided', 'subject', 'stage_gate_decision', 'dedupe', 'decision',
      'notify_kind', 'pmo_gate_decision',
      'description_en', 'A stage gate decision was recorded for a project or a site.',
      'description_ar', 'سُجِّل قرار بوابة مرحلة لمشروع أو موقع.'),
    jsonb_build_object('kind', 'demand_accepted', 'name_en', 'Demand accepted', 'name_ar', 'قُبل طلب',
      'event', 'demand_accepted', 'subject', 'pmo_demand', 'dedupe', 'demand',
      'notify_kind', 'pmo_demand_accepted',
      'description_en', 'A demand was accepted and exactly one project was created for it.',
      'description_ar', 'قُبل طلب وأُنشئ له مشروع واحد بالضبط.'),
    jsonb_build_object('kind', 'rollout_plan_approved', 'name_en', 'Rollout plan approved', 'name_ar', 'اعتُمدت خطة إطلاق',
      'event', 'rollout_plan_approved', 'subject', 'rollout_plan', 'dedupe', 'plan',
      'notify_kind', 'pmo_rollout_plan',
      'description_en', 'A rollout plan version was approved after its preview Diff.',
      'description_ar', 'اعتُمد إصدار من خطة إطلاق بعد معاينة فروقه.'),
    jsonb_build_object('kind', 'rollout_plan_applied', 'name_en', 'Rollout plan applied', 'name_ar', 'طُبِّقت خطة إطلاق',
      'event', 'rollout_plan_applied', 'subject', 'rollout_plan', 'dedupe', 'plan',
      'notify_kind', 'pmo_rollout_plan',
      'description_en', 'A rollout plan version was applied and generated the site tasks and WBS nodes.',
      'description_ar', 'طُبِّق إصدار من خطة إطلاق وولّد مهام المواقع وعقد هيكل العمل.'))
$$;

-- The notification kind joins the central catalogue when present (guarded; delivery never depends on it).
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  IF to_regprocedure('public.notif_catalogue()') IS NOT NULL THEN
    def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
    IF position('''pmo_rollout_plan''' IN def) = 0 AND position(anchor IN def) > 0 THEN
      EXECUTE replace(def, anchor, E',\n    (175, ''pmo_rollout_plan'', ''pmo'', ''Rollout plan'', ''خطة الإطلاق'', ''pmo_rollout_plan'', ARRAY[''holder''], false, false, false, false)' || anchor);
    END IF;
  END IF;
END $$;

-- Grants: tables closed to the app roles; only the definer doors read and write them.
DO $$
DECLARE t text; f text;
BEGIN
  FOREACH t IN ARRAY ARRAY['rollout_plans','rollout_plan_lines','rollout_plan_events','rollout_setting_overrides'] LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END IF;
    -- Reset rights follow the classification below: plans/lines/events are
    -- delete tables (SELECT+DELETE); rollout_setting_overrides is keep
    -- configuration, and the reset check requires SELECT+UPDATE on a keep
    -- table (to lock it during a reset) -- SELECT+DELETE there refuses
    -- every reset. The keep table gets no DELETE right.
    IF t = 'rollout_setting_overrides' THEN
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
        EXECUTE format('REVOKE DELETE ON public.%I FROM pmis_reset_owner', t);
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
        EXECUTE format('REVOKE DELETE ON public.%I FROM sham_reset_owner', t);
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
      END IF;
    ELSE
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
        EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
        EXECUTE format('GRANT SELECT, DELETE ON public.%I TO sham_reset_owner', t);
      END IF;
    END IF;
  END LOOP;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON public.task_instances, public.pmo_wbs_nodes, public.pmo_wbs_dependencies TO pmis_definer';
  EXECUTE 'GRANT SELECT ON public.sites, public.projects, public.task_definitions, public.stage_definitions, public.settings, public.users TO pmis_definer';
  FOREACH f IN ARRAY ARRAY[
    'rollout_settings_defaults()','rollout_settings_json()','rollout_settings_validate(jsonb)',
    'admin_save_rollout_settings(jsonb,text,integer)','rollout_effective_settings(uuid,text)',
    'rollout_override_save(jsonb)','rollout_scope(boolean)','rollout_plan_json(uuid)',
    'rollout_plans_json(uuid)','rollout_plan_import(jsonb)','rollout_plan_preview(uuid)',
    'rollout_recipients(public.rollout_plans)','rollout_emit_event(uuid,text)',
    'rollout_plan_decide(uuid,jsonb)','rollout_plan_apply(uuid,jsonb)','rollout_metrics(uuid)',
    'rollout_plan_event_trg()','pmo_automation_kinds()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'rollout_settings_json()','admin_save_rollout_settings(jsonb,text,integer)',
      'rollout_effective_settings(uuid,text)','rollout_override_save(jsonb)','rollout_plan_json(uuid)',
      'rollout_plans_json(uuid)','rollout_plan_import(jsonb)','rollout_plan_preview(uuid)',
      'rollout_plan_decide(uuid,jsonb)','rollout_plan_apply(uuid,jsonb)','rollout_metrics(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Project isolation for the site-bound lines (the 9921 pattern, guarded).
DO $$ BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NOT NULL
     AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL
     AND to_regprocedure('public.app_is_seeding()') IS NOT NULL THEN
    EXECUTE 'DROP POLICY IF EXISTS project_isolation ON public.rollout_plan_lines';
    EXECUTE 'CREATE POLICY project_isolation ON public.rollout_plan_lines AS RESTRICTIVE FOR ALL USING (site_id IS NULL OR NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id)) WITH CHECK (site_id IS NULL OR NOT (SELECT public.app_project_isolation_on()) OR public.app_is_seeding() OR public.app_site_project_visible(site_id))';
  END IF;
END $$;

-- Data reset coverage: plans/lines/events are project data (delete, sites part, children first);
-- scoped overrides are configuration (keep). Both patches are idempotent.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''rollout_setting_overrides''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules'', ''rollout_setting_overrides''');
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''rollout_plans''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''rollout_plan_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''rollout_plan_lines'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''rollout_plans'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 AND position('''rollout_plans''' IN def) = 0 THEN
      EXECUTE replace(def, marker, '''rollout_plan_events'', ''rollout_plan_lines'', ''rollout_plans'', ' || marker);
    END IF;
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('rollout_one_plan_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9799, 'item', 'ISDP-01',
          'tables', jsonb_build_array('rollout_plans','rollout_plan_lines','rollout_plan_events','rollout_setting_overrides'),
          'doors', jsonb_build_array('rollout_plan_import','rollout_plan_preview','rollout_plan_decide','rollout_plan_apply','rollout_metrics','admin_save_rollout_settings','rollout_override_save')),
        'ISDP-01 Rollout Plan / One Plan (migration 9799): versioned network-planning import with preview Diff, governed approval and idempotent site-task + WBS generation. Off by default.');
