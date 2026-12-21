-- 9669_pmo_allocation: PMO-04, resource allocation + skills + levelling + request-and-commit + simulation.
-- Mirror: apps/api/prisma/migrations/9669_pmo_allocation/migration.sql (kept byte-identical).
--
-- WHAT. Dated allocations of people to sites, by hours or by percentages, with skills matching, a request-and-commit workflow, conflict
--   resolution and a simulation that never writes. A request names a site, a person (an account, or a name for contractor staff without one),
--   a skill from the capacity plan, a mode (hours = a total over the dated span, percentages = a share of the person's weekly capacity) and a
--   dated span. A lead commits it; a commit is refused while any week of the span is over-allocated, so the conflict must first be resolved
--   (move the dates, reduce the hours or percentage, or reassign the person) by a person who decides — the system applies the decision.
--   The simulation runs proposed allocations against the committed ones and the capacity and returns the weekly load per person; it writes
--   nothing, and a simulation is never applied before approval. Saved simulations keep only their name, their proposals and the headline.
-- LEVELLING. N-096 / C-093 (PR #795) is read-only suggestions on the Capacity screen: it proposes moving open tasks to a later week and
--   explicitly excludes applying a shift. It does not cover dated allocation, skills matching, request-and-commit or simulation. The levelling
--   built here levels allocations (not task dates): the weekly load of a person against their capacity, and the resolve step that applies a move.
-- REUSE (nothing rebuilt). Capacity planning (#1550, migration 0666 on main): the `capacity.plan` skills list, the weekly buckets and the
--   load bands (ok up to 85 %, tight up to 100 %, over above). Per-person weekly hours read the `people` entries of `capacity.plan` when
--   they exist (#1550) and fall back to `default_weekly_hours` of this setting when they do not. Competencies register (#3400, migration
--   8616): the `staff_competencies` rows (competency, level, assessed on, valid until) behind skills matching. Simulation engine (#1933,
--   N-134 what-if, migrations 2680/2681): the saved-scenario shape, the run-never-writes rule, the version check, hide-never-delete, the
--   `overrides.reassign` grant for saves and the RLS + definer-door + data-reset shape copied below.
-- WHO. Reads need view on `sites` in the caller's regions. A request needs edit on `sites` in the site's region. Committing, resolving,
--   releasing, cancelling and saving or hiding a simulation need the existing `overrides.reassign` grant (administer; a System Admin has it
--   for every region) and, when it is limited to regions, the allocation's region must be one of them. The requester cannot commit an own
--   request. No new permission key. Hide, never delete. Every request, decision and simulation save or hide is one audit row.
-- NOTIFY. With the `notify_decisions` setting on (off by default), a commit, release, cancel or resolve tells the requester and the
--   allocated person through notify_emit (kind pmo_allocation, registered in notif_catalogue below, link to the allocation page).
--   The CSV export door reads the same region scope as the list.
-- REALLOCATION PREVIEW. With `reallocation_enabled` on (off by default), POST /pmo/allocations/reallocation-preview ranks candidate
--   site allocations by go-live urgency and the simulated actual team capacity (weights, minimum score and horizon are settings).
--   Preview/recommendation only: it never writes or applies; an authorized human decides through commit/resolve (audited there).
-- SETTING. `pmo.allocation` holds allocation defaults only. PMO type is owned solely by #3865; state reads it read-only. The
--   allocation defaults. The type is a setting only: no feature is gated by it and no behaviour changes with it. Changed only through
--   admin_set_pmo_allocation (System Admin, reason, step-up, If-Match, audited).
-- NEW OBJECTS (listed for the PR body): tables pmo_allocations, pmo_allocation_simulations, pmo_allocation_simulation_items (RLS on, forced;
--   SELECT only; no grant to the application role; written only by the definer functions); functions pmo_allocation_cfg, pmo_allocation_state,
--   admin_set_pmo_allocation, pmo_alloc_scope, pmo_alloc_person_weekly_hours, pmo_alloc_proposal_errors, pmo_alloc_loads, pmo_alloc_conflicts,
--   pmo_alloc_request, pmo_alloc_commit, pmo_alloc_release, pmo_alloc_cancel, pmo_alloc_resolve, pmo_alloc_list, pmo_alloc_get, pmo_alloc_skills,
--   pmo_alloc_simulate, pmo_alloc_simulations_json, pmo_alloc_simulation_get, pmo_alloc_simulation_save, pmo_alloc_simulation_hide,
--   pmo_alloc_notify, pmo_alloc_export.
--   Data reset: all three tables go with the plan freezes (sites part). No new permission key, role or grant beyond the doors below.

SELECT set_config('app.region_ids', '*', true);

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;

INSERT INTO settings (key, value, description, updated_at)
VALUES ('pmo.allocation',
        '{"default_mode": "hours", "default_weekly_hours": 40, "over_allocation_pct": 100, "request_ttl_days": 7, "simulation_weeks": 8, "notify_decisions": false, "reallocation_enabled": false, "reallocation_go_live_weight": 60, "reallocation_capacity_weight": 40, "reallocation_min_score": 50, "reallocation_horizon_weeks": 8}'::jsonb,
        'PMO allocation (9669): {default_mode, default_weekly_hours, over_allocation_pct, request_ttl_days, simulation_weeks, notify_decisions, reallocation_enabled, reallocation_go_live_weight, reallocation_capacity_weight, reallocation_min_score, reallocation_horizon_weeks}. Changed only through admin_set_pmo_allocation.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_allocation ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_allocation_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_allocation_delete ON settings;
CREATE TRIGGER b_settings_pmo_allocation BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.allocation') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_allocation_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.allocation' OR NEW.key = 'pmo.allocation') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_allocation_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.allocation') EXECUTE FUNCTION settings_guarded_keys();

-- The setting as stored (only the door writes it); a damaged value reads as the default.
CREATE OR REPLACE FUNCTION public.pmo_allocation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"default_mode": "hours", "default_weekly_hours": 40, "over_allocation_pct": 100, "request_ttl_days": 7, "simulation_weeks": 8, "notify_decisions": false, "reallocation_enabled": false, "reallocation_go_live_weight": 60, "reallocation_capacity_weight": 40, "reallocation_min_score": 50, "reallocation_horizon_weeks": 8, "qualification_guard_enabled": false, "qualification_warn_only": false, "critical_skill_codes": [], "qualification_warn_days": 30, "qualification_min_levels": {}, "qualification_proof_required_skills": [], "qualification_mode": "off", "critical_skill_requirements": [], "qualification_certificate_codes": {}, "qualification_waiver_enabled": true, "qualification_waiver_max_days": 366, "qualification_notify_enabled": false, "initiation_ai_draft_enabled": false, "initiation": {"enabled": true, "plan_required": true, "require_critical_role_holder": true, "require_competence_evidence": true, "competence_review_cadence_days": 90, "ai_draft_enabled": false, "notify_on_blocked": true}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.allocation';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || (v - 'pmo_type') || jsonb_build_object('initiation',
    (d -> 'initiation') || coalesce(v -> 'initiation', '{}'::jsonb)); -- strip legacy pmo_type; #3865 owns it
END $$;

CREATE OR REPLACE FUNCTION public.pmo_allocation_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; c jsonb := public.pmo_allocation_cfg();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'pmo.allocation';
  RETURN c || jsonb_build_object(
    'pmo_type', (SELECT value #>> '{}' FROM public.settings WHERE key = 'pmo.type'),
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('pmo.allocation'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_allocation(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; nxt jsonb; bad text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object' THEN
    PERFORM public.wfe_err1('/', 'invalid', 'The allocation settings must be an object.');
  END IF;
  SELECT string_agg(key, ', ' ORDER BY key COLLATE "C") INTO bad FROM jsonb_object_keys(p_body) key
   WHERE key NOT IN ('default_mode', 'default_weekly_hours', 'over_allocation_pct', 'request_ttl_days', 'simulation_weeks', 'notify_decisions', 'reallocation_enabled', 'reallocation_go_live_weight', 'reallocation_capacity_weight', 'reallocation_min_score', 'reallocation_horizon_weeks', 'qualification_guard_enabled', 'qualification_warn_only', 'critical_skill_codes', 'qualification_warn_days', 'qualification_min_levels', 'qualification_proof_required_skills', 'qualification_mode', 'critical_skill_requirements', 'qualification_certificate_codes', 'qualification_waiver_enabled', 'qualification_waiver_max_days', 'qualification_notify_enabled', 'initiation_ai_draft_enabled', 'initiation');
  IF bad IS NOT NULL THEN PERFORM public.wfe_err1('/', 'unknown_field', format('Unknown keys: %s', bad)); END IF;
  IF NOT (p_body ->> 'default_mode') IN ('hours', 'percentages') THEN
    PERFORM public.wfe_err1('/default_mode', 'invalid', 'The default allocation mode is hours or percentages.');
  END IF;
  IF jsonb_typeof(p_body -> 'default_weekly_hours') <> 'number' OR (p_body ->> 'default_weekly_hours')::numeric NOT BETWEEN 1 AND 168
     OR (p_body ->> 'default_weekly_hours')::numeric <> trunc((p_body ->> 'default_weekly_hours')::numeric) THEN
    PERFORM public.wfe_err1('/default_weekly_hours', 'invalid', 'The default weekly hours are a whole number from 1 to 168.');
  END IF;
  IF jsonb_typeof(p_body -> 'over_allocation_pct') <> 'number' OR (p_body ->> 'over_allocation_pct')::numeric NOT BETWEEN 50 AND 200
     OR (p_body ->> 'over_allocation_pct')::numeric <> trunc((p_body ->> 'over_allocation_pct')::numeric) THEN
    PERFORM public.wfe_err1('/over_allocation_pct', 'invalid', 'The over-allocation threshold is a whole percent from 50 to 200.');
  END IF;
  IF jsonb_typeof(p_body -> 'request_ttl_days') <> 'number' OR (p_body ->> 'request_ttl_days')::numeric NOT BETWEEN 1 AND 30
     OR (p_body ->> 'request_ttl_days')::numeric <> trunc((p_body ->> 'request_ttl_days')::numeric) THEN
    PERFORM public.wfe_err1('/request_ttl_days', 'invalid', 'A request stays open for a whole number of days from 1 to 30.');
  END IF;
  IF jsonb_typeof(p_body -> 'simulation_weeks') <> 'number' OR (p_body ->> 'simulation_weeks')::numeric NOT BETWEEN 1 AND 26
     OR (p_body ->> 'simulation_weeks')::numeric <> trunc((p_body ->> 'simulation_weeks')::numeric) THEN
    PERFORM public.wfe_err1('/simulation_weeks', 'invalid', 'The simulation horizon is a whole number of weeks from 1 to 26.');
  END IF;
  IF jsonb_typeof(p_body -> 'notify_decisions') <> 'boolean' THEN
    PERFORM public.wfe_err1('/notify_decisions', 'invalid', 'Decision notifications are on or off.');
  END IF;
  IF jsonb_typeof(p_body -> 'reallocation_enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/reallocation_enabled', 'invalid', 'The capacity reallocation preview is on or off.');
  END IF;
  IF jsonb_typeof(p_body -> 'reallocation_go_live_weight') <> 'number' OR (p_body ->> 'reallocation_go_live_weight')::numeric NOT BETWEEN 0 AND 100
     OR (p_body ->> 'reallocation_go_live_weight')::numeric <> trunc((p_body ->> 'reallocation_go_live_weight')::numeric) THEN
    PERFORM public.wfe_err1('/reallocation_go_live_weight', 'invalid', 'The go-live ranking weight is a whole number from 0 to 100.');
  END IF;
  IF jsonb_typeof(p_body -> 'reallocation_capacity_weight') <> 'number' OR (p_body ->> 'reallocation_capacity_weight')::numeric NOT BETWEEN 0 AND 100
     OR (p_body ->> 'reallocation_capacity_weight')::numeric <> trunc((p_body ->> 'reallocation_capacity_weight')::numeric) THEN
    PERFORM public.wfe_err1('/reallocation_capacity_weight', 'invalid', 'The capacity ranking weight is a whole number from 0 to 100.');
  END IF;
  IF (p_body ->> 'reallocation_go_live_weight')::int + (p_body ->> 'reallocation_capacity_weight')::int = 0 THEN
    PERFORM public.wfe_err1('/reallocation_capacity_weight', 'invalid', 'At least one ranking weight is above zero.');
  END IF;
  IF jsonb_typeof(p_body -> 'reallocation_min_score') <> 'number' OR (p_body ->> 'reallocation_min_score')::numeric NOT BETWEEN 0 AND 100
     OR (p_body ->> 'reallocation_min_score')::numeric <> trunc((p_body ->> 'reallocation_min_score')::numeric) THEN
    PERFORM public.wfe_err1('/reallocation_min_score', 'invalid', 'The minimum recommendation score is a whole number from 0 to 100.');
  END IF;
  IF jsonb_typeof(p_body -> 'reallocation_horizon_weeks') <> 'number' OR (p_body ->> 'reallocation_horizon_weeks')::numeric NOT BETWEEN 1 AND 26
     OR (p_body ->> 'reallocation_horizon_weeks')::numeric <> trunc((p_body ->> 'reallocation_horizon_weeks')::numeric) THEN
    PERFORM public.wfe_err1('/reallocation_horizon_weeks', 'invalid', 'The reallocation horizon is a whole number of weeks from 1 to 26.');
  END IF;
  IF p_body ? 'qualification_guard_enabled' AND jsonb_typeof(p_body -> 'qualification_guard_enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/qualification_guard_enabled', 'invalid', 'The qualification guard is on or off.');
  END IF;
  IF p_body ? 'critical_skill_codes' AND (jsonb_typeof(p_body -> 'critical_skill_codes') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'critical_skill_codes') c WHERE c !~ '^[a-z0-9_]{2,30}$')) THEN
    PERFORM public.wfe_err1('/critical_skill_codes', 'invalid', 'Critical skills are skill codes.');
  END IF;
  IF p_body ? 'qualification_warn_days' AND (jsonb_typeof(p_body -> 'qualification_warn_days') <> 'number'
     OR (p_body ->> 'qualification_warn_days')::numeric NOT BETWEEN 0 AND 365
     OR (p_body ->> 'qualification_warn_days')::numeric <> trunc((p_body ->> 'qualification_warn_days')::numeric)) THEN
    PERFORM public.wfe_err1('/qualification_warn_days', 'invalid', 'Whole days from 0 to 365.');
  END IF;
  IF p_body ? 'qualification_warn_only' AND jsonb_typeof(p_body -> 'qualification_warn_only') <> 'boolean' THEN
    PERFORM public.wfe_err1('/qualification_warn_only', 'invalid', 'Warn-only is on or off.');
  END IF;
  IF p_body ? 'initiation_ai_draft_enabled' AND jsonb_typeof(p_body -> 'initiation_ai_draft_enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/initiation_ai_draft_enabled', 'invalid', 'Initiation AI drafts are on or off.');
  END IF;
  IF p_body ? 'initiation' AND (jsonb_typeof(p_body -> 'initiation') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'initiation') x
                 WHERE x NOT IN ('enabled','plan_required','require_critical_role_holder','require_competence_evidence','competence_review_cadence_days','ai_draft_enabled','notify_on_blocked'))) THEN
    PERFORM public.wfe_err1('/initiation', 'invalid', 'Initiation settings carry only the known keys.');
  END IF;
  IF p_body ? 'qualification_min_levels' AND (jsonb_typeof(p_body -> 'qualification_min_levels') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p_body -> 'qualification_min_levels') e
                 WHERE e.key !~ '^[a-z0-9_]{2,30}$' OR e.value NOT IN ('Awareness', 'Practitioner', 'Advanced', 'Trainer'))) THEN
    PERFORM public.wfe_err1('/qualification_min_levels', 'invalid', 'Minimum levels map skill codes to Awareness, Practitioner, Advanced or Trainer.');
  END IF;
  IF p_body ? 'qualification_proof_required_skills' AND (jsonb_typeof(p_body -> 'qualification_proof_required_skills') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_body -> 'qualification_proof_required_skills') c WHERE c !~ '^[a-z0-9_]{2,30}$')) THEN
    PERFORM public.wfe_err1('/qualification_proof_required_skills', 'invalid', 'Proof-required skills are skill codes.');
  END IF;
  IF p_body ? 'qualification_mode' AND (p_body ->> 'qualification_mode') NOT IN ('off', 'warn', 'block') THEN
    PERFORM public.wfe_err1('/qualification_mode', 'invalid', 'off, warn or block.');
  END IF;
  IF p_body ? 'qualification_certificate_codes' AND (jsonb_typeof(p_body -> 'qualification_certificate_codes') <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_each_text(p_body -> 'qualification_certificate_codes') e
                 WHERE e.key !~ '^[a-z0-9_]{2,30}$' OR e.value !~ '^[a-z0-9_]{2,60}$')) THEN
    PERFORM public.wfe_err1('/qualification_certificate_codes', 'invalid', 'Certificate codes map skill codes to certificate codes.');
  END IF;
  IF p_body ? 'critical_skill_requirements' AND jsonb_typeof(p_body -> 'critical_skill_requirements') <> 'array' THEN
    PERFORM public.wfe_err1('/critical_skill_requirements', 'invalid', 'Requirements are a list per skill.');
  END IF;
  IF p_body ? 'qualification_waiver_enabled' AND jsonb_typeof(p_body -> 'qualification_waiver_enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/qualification_waiver_enabled', 'invalid', 'Waivers are on or off.');
  END IF;
  IF p_body ? 'qualification_notify_enabled' AND jsonb_typeof(p_body -> 'qualification_notify_enabled') <> 'boolean' THEN
    PERFORM public.wfe_err1('/qualification_notify_enabled', 'invalid', 'Qualification notifications are on or off.');
  END IF;
  IF p_body ? 'qualification_waiver_max_days' AND (jsonb_typeof(p_body -> 'qualification_waiver_max_days') <> 'number'
     OR (p_body ->> 'qualification_waiver_max_days')::numeric NOT BETWEEN 1 AND 730) THEN
    PERFORM public.wfe_err1('/qualification_waiver_max_days', 'invalid', 'Whole days from 1 to 730.');
  END IF;
  nxt := jsonb_build_object('default_mode', p_body ->> 'default_mode',
                            'default_weekly_hours', (p_body ->> 'default_weekly_hours')::int,
                            'over_allocation_pct', (p_body ->> 'over_allocation_pct')::int,
                            'request_ttl_days', (p_body ->> 'request_ttl_days')::int,
                            'simulation_weeks', (p_body ->> 'simulation_weeks')::int,
                            'notify_decisions', (p_body -> 'notify_decisions')::boolean,
                            'reallocation_enabled', (p_body -> 'reallocation_enabled')::boolean,
                            'reallocation_go_live_weight', (p_body ->> 'reallocation_go_live_weight')::int,
                            'reallocation_capacity_weight', (p_body ->> 'reallocation_capacity_weight')::int,
                            'reallocation_min_score', (p_body ->> 'reallocation_min_score')::int,
                            'reallocation_horizon_weeks', (p_body ->> 'reallocation_horizon_weeks')::int,
                            'qualification_guard_enabled', coalesce((p_body -> 'qualification_guard_enabled')::boolean, false),
                            'qualification_warn_only', coalesce((p_body -> 'qualification_warn_only')::boolean, false),
                            'critical_skill_codes', coalesce(p_body -> 'critical_skill_codes', '[]'::jsonb),
                            'qualification_warn_days', coalesce((p_body ->> 'qualification_warn_days')::int, 30),
                            'qualification_min_levels', coalesce(p_body -> 'qualification_min_levels', '{}'::jsonb),
                            'qualification_proof_required_skills', coalesce(p_body -> 'qualification_proof_required_skills', '[]'::jsonb),
                            'qualification_mode', coalesce(p_body ->> 'qualification_mode',
                              CASE WHEN NOT coalesce((p_body -> 'qualification_guard_enabled')::boolean, false) THEN 'off'
                                   WHEN coalesce((p_body -> 'qualification_warn_only')::boolean, false) THEN 'warn' ELSE 'block' END),
                            'critical_skill_requirements', coalesce(p_body -> 'critical_skill_requirements', '[]'::jsonb),
                            'qualification_certificate_codes', coalesce(p_body -> 'qualification_certificate_codes', '{}'::jsonb),
                            'qualification_waiver_enabled', coalesce((p_body -> 'qualification_waiver_enabled')::boolean, true),
                            'qualification_waiver_max_days', coalesce((p_body ->> 'qualification_waiver_max_days')::int, 366),
                            'qualification_notify_enabled', coalesce((p_body -> 'qualification_notify_enabled')::boolean, false),
                            'initiation_ai_draft_enabled', coalesce((p_body -> 'initiation_ai_draft_enabled')::boolean, false),
                            'initiation', jsonb_build_object('enabled', true, 'plan_required', true, 'require_critical_role_holder', true, 'require_competence_evidence', true, 'competence_review_cadence_days', 90, 'ai_draft_enabled', false, 'notify_on_blocked', true) || coalesce(p_body -> 'initiation', '{}'::jsonb));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.allocation',
          '{"default_mode": "hours", "default_weekly_hours": 40, "over_allocation_pct": 100, "request_ttl_days": 7, "simulation_weeks": 8, "notify_decisions": false, "reallocation_enabled": false, "reallocation_go_live_weight": 60, "reallocation_capacity_weight": 40, "reallocation_min_score": 50, "reallocation_horizon_weeks": 8}'::jsonb,
          'PMO allocation (9669). Changed only through admin_set_pmo_allocation.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.allocation' FOR UPDATE;
  cur := public.pmo_allocation_cfg();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.allocation') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the allocation settings.'));
  END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.allocation';
  res := public.pmo_allocation_state();
  PERFORM public.log_audit_write('pmo_allocation_update', 'setting', 'pmo.allocation', cur, public.pmo_allocation_cfg(), btrim(p_reason));
  RETURN res;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_allocation_cfg()', 'pmo_allocation_state()', 'admin_set_pmo_allocation(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION pmo_allocation_state() TO pmis_app;
    GRANT EXECUTE ON FUNCTION admin_set_pmo_allocation(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION pmo_allocation_cfg() FROM pmis_app;
  END IF;
END $$;

CREATE TABLE public.pmo_allocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  site_id uuid NOT NULL REFERENCES public.sites(id),
  region_id integer NOT NULL,
  person_id uuid REFERENCES public.users(id),
  person_name text CHECK (person_name IS NULL OR char_length(btrim(person_name)) BETWEEN 1 AND 120),
  skill_code text NOT NULL CHECK (skill_code ~ '^[a-z0-9_]{2,30}$'),
  mode text NOT NULL CHECK (mode IN ('hours', 'percentages')),
  hours numeric(10,2) CHECK (hours IS NULL OR hours > 0),
  pct integer CHECK (pct IS NULL OR pct BETWEEN 1 AND 100),
  start_date date NOT NULL,
  end_date date NOT NULL CHECK (end_date >= start_date),
  status text NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'committed', 'released', 'cancelled')),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  decision_reason text CHECK (decision_reason IS NULL OR char_length(decision_reason) BETWEEN 3 AND 1000),
  version integer NOT NULL DEFAULT 1,
  requested_by uuid NOT NULL REFERENCES public.users(id),
  decided_by uuid REFERENCES public.users(id),
  decided_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  CHECK ((mode = 'hours' AND hours IS NOT NULL AND pct IS NULL) OR (mode = 'percentages' AND pct IS NOT NULL AND hours IS NULL)),
  CHECK (person_id IS NOT NULL OR person_name IS NOT NULL)
);
CREATE TABLE public.pmo_allocation_simulations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
  note text CHECK (note IS NULL OR char_length(note) <= 1000),
  region_id integer,
  version integer NOT NULL DEFAULT 1,
  last_summary jsonb,
  created_by uuid NOT NULL REFERENCES public.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid NOT NULL REFERENCES public.users(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz
);
CREATE TABLE public.pmo_allocation_simulation_items (
  simulation_id uuid NOT NULL REFERENCES public.pmo_allocation_simulations(id),
  pos integer NOT NULL CHECK (pos BETWEEN 1 AND 20),
  kind text NOT NULL CHECK (kind IN ('allocation')),
  params jsonb NOT NULL,
  PRIMARY KEY (simulation_id, pos)
);


-- PMI-07 qualification exemptions: an approved, dated waiver of the
-- qualification guard for one person and skill. Authority (Sponsor/Board
-- proxy: the reassign administer grant with no region limit, or a System
-- Admin), reason and duration are mandatory; every grant/revoke is one
-- audit row and the holder is notified. Never silent, never permanent.
CREATE TABLE public.pmo_qualification_exemptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  person_id uuid NOT NULL REFERENCES public.users(id),
  skill_code text NOT NULL CHECK (skill_code ~ '^[a-z0-9_]{2,30}$'),
  authority text NOT NULL CHECK (authority IN ('executive_sponsor', 'steering_board')),
  reason text NOT NULL CHECK (char_length(btrim(reason)) BETWEEN 3 AND 1000),
  valid_from date NOT NULL,
  valid_until date NOT NULL CHECK (valid_until >= valid_from AND valid_until - valid_from <= 729),
  approved_by uuid NOT NULL REFERENCES public.users(id),
  revoked_by uuid REFERENCES public.users(id),
  revoked_at timestamptz,
  revoke_reason text CHECK (revoke_reason IS NULL OR char_length(btrim(revoke_reason)) BETWEEN 3 AND 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.pmo_qualification_exemptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_qualification_exemptions FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_qualification_exemptions FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_qualification_exemptions FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

ALTER TABLE public.pmo_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_allocations FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_allocations FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_allocations FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_allocation_simulations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_allocation_simulations FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_allocation_simulations FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_allocation_simulations FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();
ALTER TABLE public.pmo_allocation_simulation_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pmo_allocation_simulation_items FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON public.pmo_allocation_simulation_items FOR SELECT USING (true);
CREATE TRIGGER a_wf_backstop BEFORE INSERT OR UPDATE OR DELETE ON public.pmo_allocation_simulation_items FOR EACH ROW EXECUTE FUNCTION public.wf_backstop();

-- Regions of the caller. p_write: the reassign grant (NULL = every region); a read: view on the sites module (NULL = every region).
CREATE OR REPLACE FUNCTION public.pmo_alloc_scope(p_write boolean) RETURNS int[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_write THEN
    regs := public.wf_actor_regions('overrides.reassign', 'administer');
    IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a lead (the reassign grant) or a System Admin decides an allocation.')); END IF;
    RETURN regs;
  END IF;
  regs := public.wf_actor_regions('sites', 'view');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN regs;
END $$;

-- Weekly capacity hours of one person: the `people` entry of capacity.plan when it exists (#1550), else the default of this setting.
CREATE OR REPLACE FUNCTION public.pmo_alloc_person_weekly_hours(p_person uuid) RETURNS integer
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.capacity_plan_cfg(); p jsonb; d int := (public.pmo_allocation_cfg() ->> 'default_weekly_hours')::int;
BEGIN
  IF p_person IS NULL THEN RETURN d; END IF;
  IF jsonb_typeof(cfg -> 'people') = 'array' THEN
    SELECT value INTO p FROM jsonb_array_elements(cfg -> 'people') WHERE value ->> 'user_id' = p_person::text LIMIT 1;
    IF p IS NOT NULL AND (p ->> 'weekly_hours') ~ '^[0-9]{1,3}$' AND (p ->> 'weekly_hours')::int BETWEEN 1 AND 168 THEN RETURN (p ->> 'weekly_hours')::int; END IF;
  END IF;
  RETURN d;
END $$;

-- The Monday of the week a date falls in.
CREATE OR REPLACE FUNCTION public.pmo_alloc_week_monday(d date) RETURNS date
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT date_trunc('week', d::timestamp)::date
$$;

-- Weekly hours one allocation takes: hours spread evenly over the weeks its span covers, or the percentage of the person's weekly capacity.
CREATE OR REPLACE FUNCTION public.pmo_alloc_weekly_hours(p_mode text, p_hours numeric, p_pct integer, p_start date, p_end date, p_person uuid) RETURNS numeric
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE weeks int := greatest(1, ceil((p_end - p_start + 1)::numeric / 7.0)::int);
BEGIN
  IF p_mode = 'percentages' THEN RETURN round(p_pct::numeric * public.pmo_alloc_person_weekly_hours(p_person) / 100.0, 2); END IF;
  RETURN round(p_hours / weeks::numeric, 2);
END $$;

-- Validation of a proposal list: an array of at most 20 allocation-shaped objects. Returns the error items (empty array = valid).
CREATE OR REPLACE FUNCTION public.pmo_alloc_proposal_errors(p_alloc jsonb) RETURNS jsonb
LANGUAGE plpgsql IMMUTABLE SET search_path = pg_catalog, public AS $$
DECLARE errs jsonb := '[]'::jsonb; a jsonb; i int := 0; k text; kk text;
  allowed text[] := ARRAY['site_id', 'person_id', 'person_name', 'skill_code', 'mode', 'hours', 'pct', 'start_date', 'end_date', 'note'];
BEGIN
  IF p_alloc IS NULL THEN RETURN errs; END IF;
  IF jsonb_typeof(p_alloc) <> 'array' THEN RETURN jsonb_build_array(jsonb_build_object('path', '/proposals', 'code', 'invalid', 'message', 'A list of allocations.')); END IF;
  IF jsonb_array_length(p_alloc) > 20 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals', 'code', 'too_many', 'message', 'At most 20 allocations.')); RETURN errs; END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(p_alloc) LOOP
    i := i + 1;
    IF jsonb_typeof(a) <> 'object' THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1), 'code', 'invalid', 'message', 'An object.')); CONTINUE; END IF;
    FOR kk IN SELECT jsonb_object_keys(a) LOOP
      IF NOT kk = ANY (allowed) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/' || kk, 'code', 'unknown_key', 'message', 'Unknown key.')); END IF;
    END LOOP;
    IF NOT (a ? 'site_id') OR (a ->> 'site_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/site_id', 'code', 'required', 'message', 'A proposal names its site.')); END IF;
    IF NOT (a ? 'person_id') AND NOT (a ? 'person_name') THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/person_id', 'code', 'required', 'message', 'A proposal names its person.')); END IF;
    IF (a ? 'person_id') AND (a ->> 'person_id') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/person_id', 'code', 'invalid', 'message', 'A person id.')); END IF;
    IF (a ? 'person_name') AND (jsonb_typeof(a -> 'person_name') <> 'string' OR char_length(btrim(a ->> 'person_name')) NOT BETWEEN 1 AND 120) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/person_name', 'code', 'invalid', 'message', 'A person name of 1 to 120 characters.')); END IF;
    IF NOT (a ? 'skill_code') OR (a ->> 'skill_code') !~ '^[a-z0-9_]{2,30}$' THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/skill_code', 'code', 'required', 'message', 'A proposal names its skill.')); END IF;
    IF NOT (a ->> 'mode') IN ('hours', 'percentages') THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/mode', 'code', 'invalid', 'message', 'hours or percentages.')); END IF;
    IF (a ->> 'mode') = 'hours' AND (NOT (a ? 'hours') OR jsonb_typeof(a -> 'hours') <> 'number' OR (a ->> 'hours')::numeric <= 0 OR (a ->> 'hours')::numeric > 10000) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/hours', 'code', 'out_of_range', 'message', 'Hours above 0 and up to 10000.')); END IF;
    IF (a ->> 'mode') = 'percentages' AND (NOT (a ? 'pct') OR jsonb_typeof(a -> 'pct') <> 'number' OR (a ->> 'pct') !~ '^[0-9]{1,3}$' OR (a ->> 'pct')::int NOT BETWEEN 1 AND 100) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/pct', 'code', 'out_of_range', 'message', 'A whole percentage from 1 to 100.')); END IF;
    IF NOT (a ? 'start_date') OR (a ->> 'start_date') !~ '^\d{4}-\d{2}-\d{2}$' OR NOT (a ? 'end_date') OR (a ->> 'end_date') !~ '^\d{4}-\d{2}-\d{2}$'
       OR (a ->> 'end_date')::date < (a ->> 'start_date')::date OR (a ->> 'end_date')::date - (a ->> 'start_date')::date > 365 THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/end_date', 'code', 'invalid', 'message', 'A dated span of at most 366 days, ending on or after it starts.')); END IF;
    IF (a ? 'note') AND (jsonb_typeof(a -> 'note') <> 'string' OR char_length(a ->> 'note') > 1000) THEN
      errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals/' || (i - 1) || '/note', 'code', 'invalid', 'message', 'At most 1000 characters.')); END IF;
  END LOOP;
  RETURN errs;
END $$;

-- The weekly load per person over a window: committed allocations (plus one extra proposal when given) against the person's weekly capacity.
-- p_extra is one allocation-shaped object, or NULL. p_exclude leaves one committed allocation out (a resolve checks its new values, not its old ones).
-- Returns one row per person and week that carries any load.
CREATE OR REPLACE FUNCTION public.pmo_alloc_loads(p_region integer, p_from date, p_to date, p_extra jsonb, p_exclude uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  regs int[]; more int[]; cfg jsonb := public.pmo_allocation_cfg(); over_pct int := (cfg ->> 'over_allocation_pct')::int;
  from_d date := coalesce(p_from, public.cal_today()); to_d date := coalesce(p_to, public.cal_today() + ((cfg ->> 'simulation_weeks')::int * 7));
  wk date; rows jsonb;
BEGIN
  -- The loads door serves readers, requesters (sites edit) and deciders (reassign): the union of their regions.
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('sites', 'view');
  more := public.wf_actor_regions('sites', 'edit');
  IF regs IS NOT NULL AND more IS NULL THEN regs := NULL; ELSIF regs IS NOT NULL THEN regs := ARRAY(SELECT DISTINCT unnest(regs || more)); END IF;
  more := public.wf_actor_regions('overrides.reassign', 'administer');
  IF regs IS NOT NULL AND more IS NULL THEN regs := NULL; ELSIF regs IS NOT NULL THEN regs := ARRAY(SELECT DISTINCT unnest(regs || more)); END IF;
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_region IS NOT NULL AND regs IS NOT NULL AND NOT (p_region = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF to_d < from_d OR to_d - from_d > 365 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/to', 'code', 'invalid', 'message', 'A window of at most 366 days.')))); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('person_id', g.person_id, 'person_name', g.person_name, 'week', g.week,
           'capacity_hours', g.cap, 'allocated_hours', g.alloc, 'load_pct', g.load_pct,
           'status', CASE WHEN g.load_pct > over_pct THEN 'over' WHEN g.load_pct > 85 THEN 'tight' ELSE 'ok' END,
           'allocation_ids', g.ids) ORDER BY g.load_pct DESC, g.week, g.person_name), '[]'::jsonb) INTO rows
    FROM (SELECT x.person_id, coalesce(max(x.person_name), max(u.display_name), x.person_id::text) AS person_name, x.week,
                 public.pmo_alloc_person_weekly_hours(x.person_id) AS cap,
                 round(sum(x.weekly), 2) AS alloc,
                 round(sum(x.weekly) / public.pmo_alloc_person_weekly_hours(x.person_id) * 100) AS load_pct,
                 array_agg(DISTINCT x.alloc_id) FILTER (WHERE x.alloc_id IS NOT NULL) AS ids
            FROM (SELECT a.person_id, a.person_name, public.pmo_alloc_week_monday(d.w) AS week, a.id AS alloc_id,
                         public.pmo_alloc_weekly_hours(a.mode, a.hours, a.pct, a.start_date, a.end_date, a.person_id) AS weekly
                    FROM public.pmo_allocations a
                    JOIN LATERAL (SELECT generate_series(public.pmo_alloc_week_monday(greatest(a.start_date, from_d)), public.pmo_alloc_week_monday(least(a.end_date, to_d)), interval '7 days')::date AS w) d ON true
                   WHERE a.status = 'committed' AND a.removed_at IS NULL AND a.id IS DISTINCT FROM p_exclude AND (regs IS NULL OR a.region_id = ANY (regs))
                     AND (p_region IS NULL OR a.region_id = p_region)
                  UNION ALL
                  SELECT (p_extra ->> 'person_id')::uuid, p_extra ->> 'person_name', public.pmo_alloc_week_monday(d.w), NULL,
                         public.pmo_alloc_weekly_hours(p_extra ->> 'mode', (p_extra ->> 'hours')::numeric, (p_extra ->> 'pct')::int,
                                                       (p_extra ->> 'start_date')::date, (p_extra ->> 'end_date')::date, (p_extra ->> 'person_id')::uuid)
                    FROM LATERAL (SELECT generate_series(public.pmo_alloc_week_monday(greatest((p_extra ->> 'start_date')::date, from_d)),
                                                         public.pmo_alloc_week_monday(least((p_extra ->> 'end_date')::date, to_d)), interval '7 days')::date AS w) d
                   WHERE p_extra IS NOT NULL) x
            LEFT JOIN public.users u ON u.id = x.person_id
           WHERE x.week BETWEEN public.pmo_alloc_week_monday(from_d) AND public.pmo_alloc_week_monday(to_d)
           GROUP BY x.person_id, CASE WHEN x.person_id IS NULL THEN x.person_name END, x.week) g;
  RETURN rows;
END $$;

-- Over-allocation detection: the person-weeks whose load is above the threshold, with the allocations behind each one.
CREATE OR REPLACE FUNCTION public.pmo_alloc_conflicts(p_region integer, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE loads jsonb := public.pmo_alloc_loads(p_region, p_from, p_to, NULL); over jsonb;
BEGIN
  SELECT coalesce(jsonb_agg(v ORDER BY (v ->> 'load_pct')::int DESC, (v ->> 'week'), (v ->> 'person_name')), '[]'::jsonb) INTO over
    FROM jsonb_array_elements(loads) v WHERE v ->> 'status' = 'over';
  RETURN jsonb_build_object('as_of', public.cal_today(), 'region_id', p_region, 'items', over);
END $$;

-- One allocation as JSON, with the skill name and the derived expired flag of an open request.
CREATE OR REPLACE FUNCTION public.pmo_alloc_row_json(a public.pmo_allocations) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', a.id, 'site_id', a.site_id, 'site_code', s.site_code, 'region_id', a.region_id,
    'person_id', a.person_id, 'person_name', coalesce(a.person_name, u.display_name), 'skill_code', a.skill_code,
    'skill_name', (SELECT value ->> 'name_en' FROM jsonb_array_elements(public.capacity_plan_cfg() -> 'skills') WHERE value ->> 'code' = a.skill_code LIMIT 1),
    'mode', a.mode, 'hours', a.hours, 'pct', a.pct, 'start_date', a.start_date, 'end_date', a.end_date,
    'status', a.status, 'note', a.note, 'decision_reason', a.decision_reason, 'version', a.version,
    'requested_by_name', rb.display_name, 'decided_by_name', db.display_name, 'decided_at', a.decided_at,
    'created_at', a.created_at, 'updated_at', a.updated_at,
    'expired', (a.status = 'requested' AND a.created_at < now() - ((public.pmo_allocation_cfg() ->> 'request_ttl_days')::int || ' days')::interval))
  FROM public.sites s LEFT JOIN public.users u ON u.id = a.person_id
    LEFT JOIN public.users rb ON rb.id = a.requested_by LEFT JOIN public.users db ON db.id = a.decided_by
  WHERE s.id = a.site_id
$$;


-- Tell the requester and the allocated person about a decision, when the setting is on. One notice per person, never to the actor.
CREATE OR REPLACE FUNCTION public.pmo_alloc_notify(a public.pmo_allocations, p_title text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); rcpts uuid[];
BEGIN
  IF NOT coalesce((public.pmo_allocation_cfg() ->> 'notify_decisions')::boolean, false) THEN RETURN; END IF;
  SELECT array_agg(DISTINCT u) INTO rcpts FROM unnest(ARRAY[a.requested_by, a.person_id]) u WHERE u IS NOT NULL AND u <> actor;
  IF rcpts IS NULL THEN RETURN; END IF;
  PERFORM public.notify_emit(rcpts, 'pmo_allocation', p_title,
    coalesce(a.person_name, 'A person') || ' - ' || a.skill_code || ', ' || a.start_date::text || ' to ' || a.end_date::text || ' (' || a.status || ').',
    '/pmo/allocation', NULL, a.region_id, 'pmo_allocation');
END $$;


-- Qualification guard (PLC-078/099, PMI-07): when the stored setting
-- enables it and the skill is named critical, the person needs a direct
-- Competencies row (8616) valid through the allocation end, at or above
-- the stored minimum level for the skill, and — where certificate/proof
-- is required for the skill — a proof reference with a recorded expiry
-- (no expiry is never silently permanent there). An approved in-date
-- exemption passes as exempt. Warn-only mode never refuses here; the
-- verdict/warning is surfaced by the skills and gap doors instead.
-- The same verdict as qualification.rules.ts; off by default.
CREATE OR REPLACE FUNCTION public.pmo_alloc_qualification_guard(p_person uuid, p_skill text, p_end date, p_start date DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cfg jsonb := public.pmo_allocation_cfg(); emp text; ok boolean; min_level text; proof_req boolean; evidence_req boolean; expiry_req boolean; cert_code text; mode text; status text; ex_until date; valid_until date; req jsonb;
BEGIN
  mode := coalesce(cfg ->> 'qualification_mode',
    CASE WHEN NOT coalesce((cfg ->> 'qualification_guard_enabled')::boolean, false) THEN 'off'
         WHEN coalesce((cfg ->> 'qualification_warn_only')::boolean, false) THEN 'warn' ELSE 'block' END);
  IF mode = 'off' THEN RETURN jsonb_build_object('status', 'guard_off', 'mode', mode, 'eligible', true, 'blocked', false, 'warning', false); END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cfg -> 'critical_skill_codes', '[]'::jsonb)) c
                 WHERE lower(c) = lower(p_skill)) THEN
    RETURN jsonb_build_object('status', 'not_critical', 'mode', mode, 'eligible', true, 'blocked', false, 'warning', false);
  END IF;
  IF p_person IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/person_id', 'code', 'qualification_missing',
        'message', 'Critical work names a person whose qualification can be checked.'))));
  END IF;
  SELECT max(e.valid_until) INTO ex_until FROM public.pmo_qualification_exemptions e
   WHERE e.person_id = p_person AND lower(e.skill_code) = lower(p_skill)
     AND e.revoked_at IS NULL AND e.valid_from <= coalesce(p_start, p_end) AND e.valid_until >= p_end;
  IF ex_until IS NOT NULL AND coalesce((cfg ->> 'qualification_waiver_enabled')::boolean, true) THEN
    RETURN jsonb_build_object('status', 'exempt', 'mode', mode, 'eligible', true, 'blocked', false,
      'warning', true, 'waiver_until', ex_until, 'warnings',
      jsonb_build_array('qualification_exempt:' || lower(p_skill) || ':' || ex_until::text));
  END IF;
  SELECT r INTO req FROM jsonb_array_elements(coalesce(cfg -> 'critical_skill_requirements', '[]'::jsonb)) r
   WHERE lower(r ->> 'skill_code') = lower(p_skill) LIMIT 1;
  min_level := coalesce(cfg -> 'qualification_min_levels' ->> lower(p_skill), req ->> 'min_level');
  proof_req := EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cfg -> 'qualification_proof_required_skills', '[]'::jsonb)) c
                        WHERE lower(c) = lower(p_skill))
               OR coalesce((req ->> 'mandatory_certificate')::boolean, false);
  cert_code := lower(coalesce(cfg -> 'qualification_certificate_codes' ->> lower(p_skill), req ->> 'certificate_code', ''));
  IF cert_code <> '' THEN proof_req := true; END IF;
  -- The register owner (8616) records proof as certificate_no; a mandatory
  -- certificate therefore also demands that evidence and a recorded expiry.
  evidence_req := proof_req OR coalesce((req ->> 'require_evidence')::boolean, false);
  expiry_req := proof_req OR coalesce((req ->> 'require_expiry')::boolean, false);
  SELECT employee_id INTO emp FROM public.users WHERE id = p_person;
  SELECT EXISTS (SELECT 1 FROM public.register_records r
                 WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
                   AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
                   AND ((r.data ->> 'holder_user') = p_person::text
                        OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
                   AND (min_level IS NULL OR CASE r.data ->> 'competency_level'
                          WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
                          WHEN 'Practitioner' THEN 2 WHEN 'Awareness' THEN 1 ELSE 0 END
                        >= CASE min_level WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
                          WHEN 'Practitioner' THEN 2 ELSE 1 END)
                   AND (NOT proof_req OR nullif(btrim(coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NOT NULL)
                   AND (cert_code = '' OR lower(coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no', '')) = cert_code)
                   AND (NOT evidence_req OR nullif(btrim(coalesce(r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NOT NULL)
                   AND (CASE WHEN expiry_req THEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
                                  AND (r.data ->> 'expiry_date')::date >= p_end
                             ELSE coalesce(r.data ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
                                  OR (r.data ->> 'expiry_date')::date >= p_end END)) INTO ok;
  SELECT max(CASE WHEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data ->> 'expiry_date')::date END)
    INTO valid_until FROM public.register_records r
   WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
     AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
     AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
     AND (min_level IS NULL OR CASE r.data ->> 'competency_level'
            WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
            WHEN 'Practitioner' THEN 2 WHEN 'Awareness' THEN 1 ELSE 0 END
          >= CASE min_level WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
            WHEN 'Practitioner' THEN 2 ELSE 1 END)
     AND (NOT proof_req OR nullif(btrim(coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NOT NULL)
     AND (cert_code = '' OR lower(coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no', '')) = cert_code)
     AND (NOT evidence_req OR nullif(btrim(coalesce(r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NOT NULL)
     AND (CASE WHEN expiry_req THEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
                    AND (r.data ->> 'expiry_date')::date >= p_end
               ELSE coalesce(r.data ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
                    OR (r.data ->> 'expiry_date')::date >= p_end END);
  IF ok THEN
    status := CASE WHEN valid_until IS NOT NULL
      AND valid_until <= p_end + coalesce((cfg ->> 'qualification_warn_days')::int, 30)
      THEN 'expiring_soon' ELSE 'eligible' END;
    RETURN jsonb_build_object('status', status, 'mode', mode, 'eligible', true, 'blocked', false,
      'warning', status = 'expiring_soon', 'valid_until', valid_until,
      'warnings', CASE WHEN status = 'expiring_soon'
        THEN jsonb_build_array('qualification_expiring_soon:' || lower(p_skill) || ':' || valid_until::text)
        ELSE '[]'::jsonb END);
  END IF;
  status := CASE
    WHEN NOT EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))) THEN 'missing'
    WHEN min_level IS NOT NULL AND EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
        AND CASE r.data ->> 'competency_level' WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
              WHEN 'Practitioner' THEN 2 WHEN 'Awareness' THEN 1 ELSE 0 END
            < CASE min_level WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3 WHEN 'Practitioner' THEN 2 ELSE 1 END)
      AND NOT EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
        AND CASE r.data ->> 'competency_level' WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
              WHEN 'Practitioner' THEN 2 WHEN 'Awareness' THEN 1 ELSE 0 END
            >= CASE min_level WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3 WHEN 'Practitioner' THEN 2 ELSE 1 END)
      THEN 'below_min_level'
    WHEN cert_code <> '' AND EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
        AND (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'expiry_date')::date >= p_end
        AND lower(coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no', '')) <> cert_code)
      THEN 'certificate_missing'
    WHEN proof_req AND EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
        AND (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'expiry_date')::date >= p_end
        AND nullif(btrim(coalesce(r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NULL)
      THEN 'proof_missing'
    WHEN evidence_req AND EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
        AND (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'expiry_date')::date >= p_end
        AND nullif(btrim(coalesce(r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NULL)
      THEN 'evidence_missing'
    WHEN expiry_req AND EXISTS (SELECT 1 FROM public.register_records r
      WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
        AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
        AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp))
        AND coalesce(r.data ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$')
      THEN CASE WHEN proof_req THEN 'proof_no_expiry' ELSE 'expiry_missing' END
    ELSE 'expired' END;
  IF mode = 'warn' THEN
    RETURN jsonb_build_object('status', status, 'mode', mode, 'eligible', true, 'blocked', false,
      'warning', true, 'valid_until', valid_until,
      'warnings', jsonb_build_array('qualification_' || status || ':' || lower(p_skill)));
  END IF;
  PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
    jsonb_build_object('path', '/skill_code', 'code', 'qualification_' || status,
      'message', 'No qualification for this critical skill is valid through the allocation end at the required level, certificate and proof.')),
    'qualification', jsonb_build_object('status', status, 'mode', mode, 'blocked', true)));
  RETURN NULL;
END $$;

-- One deduped qualification notice through the centralized unit, only
-- when the stored setting enables it and the verdict warns.
CREATE OR REPLACE FUNCTION public.pmo_alloc_qualification_notify(p_person uuid, p_skill text, p_verdict jsonb, p_region integer, p_extra uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); rcpts uuid[];
BEGIN
  IF NOT coalesce((public.pmo_allocation_cfg() ->> 'qualification_notify_enabled')::boolean, false) THEN RETURN; END IF;
  IF NOT coalesce((p_verdict ->> 'warning')::boolean, false) THEN RETURN; END IF;
  SELECT array_agg(DISTINCT u) INTO rcpts FROM unnest(ARRAY[p_person, p_extra]) u WHERE u IS NOT NULL AND u <> actor;
  IF rcpts IS NULL THEN RETURN; END IF;
  PERFORM public.notify_emit(rcpts, 'pmo_allocation',
    'Qualification warning: ' || lower(p_skill) || ' (' || (p_verdict ->> 'status') || ')',
    'Qualification for ' || lower(p_skill) || ' is ' || (p_verdict ->> 'status')
      || coalesce(' until ' || (p_verdict ->> 'valid_until'), '') || '. Renewal or an approved exemption is due.',
    '/pmo/allocation', NULL, p_region, 'pmo_allocation');
END $$;

-- Grant a qualification exemption (PMI-07). Only the Sponsor/Board
-- authority proxy: reassign administer with no region limit (a System
-- Admin qualifies), never the holder themself. Reason and a duration of
-- at most 366 days are mandatory; audited; the holder is notified.
CREATE OR REPLACE FUNCTION public.pmo_qual_exemption_grant(p_person uuid, p_skill text, p_authority text, p_reason text, p_from date, p_until date) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; eid uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('overrides.reassign', 'administer');
  IF regs IS NOT NULL THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A qualification exemption needs Sponsor/Board authority (unlimited reassign administer or System Admin).'));
  END IF;
  IF p_person IS NULL OR NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_person) THEN
    PERFORM public.wfe_err1('/person_id', 'invalid', 'A person.'); END IF;
  IF p_person = actor THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Nobody exempts themself.')); END IF;
  IF p_skill IS NULL OR p_skill !~ '^[a-z0-9_]{2,30}$' THEN
    PERFORM public.wfe_err1('/skill_code', 'invalid', 'A skill code.'); END IF;
  IF p_authority NOT IN ('executive_sponsor', 'steering_board') THEN
    PERFORM public.wfe_err1('/authority', 'invalid', 'executive_sponsor or steering_board.'); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wfe_err1('/reason', 'invalid', 'A reason of 3 to 1000 characters.'); END IF;
  IF NOT coalesce((public.pmo_allocation_cfg() ->> 'qualification_waiver_enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Qualification waivers are off in settings.')); END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(public.pmo_allocation_cfg() -> 'critical_skill_codes', '[]'::jsonb)) c
                  WHERE lower(c) = lower(p_skill))
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(public.pmo_allocation_cfg() -> 'critical_skill_requirements', '[]'::jsonb)) r
                  WHERE lower(r ->> 'skill_code') = lower(p_skill)) THEN
    PERFORM public.wfe_err1('/skill_code', 'invalid', 'An exemption is only for a stored critical skill.'); END IF;
  IF p_from IS NULL OR p_until IS NULL OR p_until < p_from
     OR p_until - p_from + 1 > coalesce((public.pmo_allocation_cfg() ->> 'qualification_waiver_max_days')::int, 366) THEN
    PERFORM public.wfe_err1('/valid_until', 'invalid', 'A dated exemption within the stored maximum days.'); END IF;
  INSERT INTO public.pmo_qualification_exemptions (person_id, skill_code, authority, reason, valid_from, valid_until, approved_by)
    VALUES (p_person, lower(p_skill), p_authority, btrim(p_reason), p_from, p_until, actor) RETURNING id INTO eid;
  PERFORM public.log_audit_write('pmo_qualification_exemption_grant', 'pmo_qualification_exemption', eid::text, NULL,
    jsonb_build_object('person_id', p_person, 'skill_code', lower(p_skill), 'authority', p_authority,
      'valid_from', p_from, 'valid_until', p_until), btrim(p_reason));
  PERFORM public.notify_emit(ARRAY[p_person], 'pmo_allocation', 'Qualification exemption granted',
    'Exemption for ' || lower(p_skill) || ' from ' || p_from::text || ' to ' || p_until::text || ' (' || p_authority || ').',
    '/pmo/allocation', NULL, NULL, 'pmo_allocation');
  RETURN jsonb_build_object('id', eid, 'person_id', p_person, 'skill_code', lower(p_skill),
    'authority', p_authority, 'reason', btrim(p_reason), 'valid_from', p_from, 'valid_until', p_until,
    'approved_by', actor, 'revoked_at', NULL);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_qual_exemption_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); regs int[]; e public.pmo_qualification_exemptions%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('overrides.reassign', 'administer');
  IF regs IS NOT NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN
    PERFORM public.wfe_err1('/reason', 'invalid', 'A reason of 3 to 1000 characters.'); END IF;
  SELECT * INTO e FROM public.pmo_qualification_exemptions WHERE id = p_id AND revoked_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.pmo_qualification_exemptions SET revoked_by = actor, revoked_at = now(), revoke_reason = btrim(p_reason) WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_qualification_exemption_revoke', 'pmo_qualification_exemption', p_id::text,
    jsonb_build_object('person_id', e.person_id, 'skill_code', e.skill_code), NULL, btrim(p_reason));
  PERFORM public.notify_emit(ARRAY[e.person_id], 'pmo_allocation', 'Qualification exemption revoked',
    'Exemption for ' || e.skill_code || ' was revoked.', '/pmo/allocation', NULL, NULL, 'pmo_allocation');
  RETURN jsonb_build_object('id', p_id, 'revoked_by', actor, 'revoked_at', now());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_qual_exemptions_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[];
BEGIN
  regs := public.pmo_alloc_scope(false);
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id', e.id, 'person_id', e.person_id, 'person_name', u.display_name, 'skill_code', e.skill_code,
      'authority', e.authority, 'reason', e.reason, 'valid_from', e.valid_from, 'valid_until', e.valid_until,
      'approved_by', e.approved_by, 'revoked_at', e.revoked_at) ORDER BY e.valid_until DESC)
    FROM public.pmo_qualification_exemptions e JOIN public.users u ON u.id = e.person_id), '[]'::jsonb));
END $$;

-- Qualification gap report (PMI-07) from the live Competencies register:
-- every holder of a critical skill with the same verdict the guard uses
-- (expired, below minimum level, proof missing, proof with no expiry,
-- expiring inside the warn window, exempt, eligible), plus renewal due
-- dates. Read-only; the service adds eligible alternatives per gap.
CREATE OR REPLACE FUNCTION public.pmo_alloc_qualification_gaps(p_end date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; cfg jsonb := public.pmo_allocation_cfg(); end_d date := coalesce(p_end, public.cal_today()); rows jsonb;
BEGIN
  regs := public.pmo_alloc_scope(false);
  SELECT coalesce(jsonb_agg(row ORDER BY row ->> 'skill_code', row ->> 'status', row ->> 'person_name'), '[]'::jsonb) INTO rows FROM (
    SELECT jsonb_build_object(
      'person_id', coalesce(hu.id, eu.id), 'person_name', coalesce(hu.display_name, eu.display_name),
      'skill_code', lower(r.data ->> 'competency'), 'level', r.data ->> 'competency_level',
      'certificate_no', r.data ->> 'certificate_no', 'proof_ref', r.data ->> 'proof_ref', 'certificate_code', coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no'), 'evidence_ref', coalesce(r.data ->> 'evidence_ref', r.data ->> 'proof_ref'),
      'valid_until', CASE WHEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN r.data ->> 'expiry_date' END,
      'critical', true,
      'status', CASE
        WHEN coalesce((cfg ->> 'qualification_waiver_enabled')::boolean, true)
             AND EXISTS (SELECT 1 FROM public.pmo_qualification_exemptions e
                      WHERE e.person_id = coalesce(hu.id, eu.id) AND lower(e.skill_code) = lower(r.data ->> 'competency')
                        AND e.revoked_at IS NULL AND e.valid_from <= end_d AND e.valid_until >= end_d) THEN 'exempt'
        WHEN (cfg -> 'qualification_min_levels' ->> lower(r.data ->> 'competency')) IS NOT NULL
             AND CASE r.data ->> 'competency_level' WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3
                   WHEN 'Practitioner' THEN 2 WHEN 'Awareness' THEN 1 ELSE 0 END
                 < CASE cfg -> 'qualification_min_levels' ->> lower(r.data ->> 'competency')
                     WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3 WHEN 'Practitioner' THEN 2 ELSE 1 END
          THEN 'below_min_level'
        WHEN coalesce(cfg -> 'qualification_certificate_codes' ->> lower(r.data ->> 'competency'), '') <> ''
             AND lower(coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no', ''))
                 <> lower(cfg -> 'qualification_certificate_codes' ->> lower(r.data ->> 'competency'))
          THEN 'certificate_missing'
        WHEN (EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cfg -> 'qualification_proof_required_skills', '[]'::jsonb)) c
                      WHERE lower(c) = lower(r.data ->> 'competency'))
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(cfg -> 'critical_skill_requirements', '[]'::jsonb)) q
                      WHERE lower(q ->> 'skill_code') = lower(r.data ->> 'competency')
                        AND (coalesce((q ->> 'mandatory_certificate')::boolean, false)
                             OR coalesce(q ->> 'certificate_code', '') <> '')))
             AND nullif(btrim(coalesce(r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NULL
          THEN 'proof_missing'
        WHEN EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(cfg -> 'critical_skill_requirements', '[]'::jsonb)) q
                      WHERE lower(q ->> 'skill_code') = lower(r.data ->> 'competency')
                        AND coalesce((q ->> 'require_evidence')::boolean, false))
             AND nullif(btrim(coalesce(r.data ->> 'certificate_no', r.data ->> 'proof_ref', r.data ->> 'evidence_ref', '')), '') IS NULL
          THEN 'evidence_missing'
        WHEN (EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cfg -> 'qualification_proof_required_skills', '[]'::jsonb)) c
                      WHERE lower(c) = lower(r.data ->> 'competency'))
              OR EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(cfg -> 'critical_skill_requirements', '[]'::jsonb)) q
                      WHERE lower(q ->> 'skill_code') = lower(r.data ->> 'competency')
                        AND (coalesce((q ->> 'mandatory_certificate')::boolean, false)
                             OR coalesce(q ->> 'certificate_code', '') <> ''
                             OR coalesce((q ->> 'require_expiry')::boolean, false))))
             AND coalesce(r.data ->> 'expiry_date', '') !~ '^\d{4}-\d{2}-\d{2}$'
          THEN 'proof_no_expiry'
        WHEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' AND (r.data ->> 'expiry_date')::date < end_d THEN 'expired'
        WHEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
             AND (r.data ->> 'expiry_date')::date <= end_d + coalesce((cfg ->> 'qualification_warn_days')::int, 30)
          THEN 'expiring_soon'
        ELSE 'eligible' END) AS row
      FROM public.register_records r
      LEFT JOIN public.users hu ON (r.data ->> 'holder_user') ~ '^[0-9a-fA-F-]{36}$' AND hu.id = (r.data ->> 'holder_user')::uuid
      LEFT JOIN public.users eu ON eu.employee_id IS NOT NULL AND eu.employee_id = (r.data ->> 'employee_no')
     WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
       AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cfg -> 'critical_skill_codes', '[]'::jsonb)) c
                    WHERE lower(c) = lower(coalesce(r.data ->> 'competency', '')))
  ) x;
  -- Allocated critical holders with no register row are missing, not invisible.
  SELECT rows || coalesce(jsonb_agg(jsonb_build_object(
      'person_id', a.person_id, 'person_name', coalesce(u.display_name, a.person_name),
      'skill_code', lower(a.skill_code), 'level', NULL, 'certificate_no', NULL, 'proof_ref', NULL,
      'certificate_code', NULL, 'evidence_ref', NULL, 'valid_until', NULL, 'critical', true,
      'status', 'missing')), '[]'::jsonb) INTO rows
    FROM (SELECT DISTINCT person_id, person_name, skill_code FROM public.pmo_allocations
           WHERE removed_at IS NULL AND status IN ('requested', 'committed') AND person_id IS NOT NULL
             AND (regs IS NULL OR region_id = ANY (regs))
             AND EXISTS (SELECT 1 FROM jsonb_array_elements_text(coalesce(cfg -> 'critical_skill_codes', '[]'::jsonb)) c
                          WHERE lower(c) = lower(skill_code))) a
    LEFT JOIN public.users u ON u.id = a.person_id
   WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(rows) x
                      WHERE (x ->> 'person_id') = a.person_id::text AND lower(x ->> 'skill_code') = lower(a.skill_code));
  RETURN jsonb_build_object('as_of', end_d, 'guard_enabled', coalesce((cfg ->> 'qualification_guard_enabled')::boolean, false),
    'mode', coalesce(cfg ->> 'qualification_mode', 'off'),
    'warn_only', coalesce((cfg ->> 'qualification_warn_only')::boolean, false), 'rows', rows);
END $$;

-- Request capacity: a dated allocation in status requested. The answer also lists the weeks the request would push over capacity.
CREATE OR REPLACE FUNCTION public.pmo_alloc_request(p_site uuid, p_person uuid, p_person_name text, p_skill text, p_mode text, p_hours numeric, p_pct integer, p_start date, p_end date, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); regs int[]; site public.sites%ROWTYPE; errs jsonb := '[]'::jsonb;
  aid uuid; extra jsonb; loads jsonb; would jsonb; qual jsonb; nm text := nullif(btrim(coalesce(p_person_name, '')), '');
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  regs := public.wf_actor_regions('sites', 'edit');
  IF regs IS NOT NULL AND cardinality(regs) = 0 THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only an editor of the site requests capacity.')); END IF;
  SELECT * INTO site FROM public.sites WHERE id = p_site AND is_active AND overall_status IS DISTINCT FROM 'cancelled';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF regs IS NOT NULL AND NOT (site.region_id = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_person IS NULL AND nm IS NULL THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/person_id', 'code', 'required', 'message', 'A request names its person.')); END IF;
  IF p_person IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_person) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/person_id', 'code', 'invalid', 'message', 'Not a person.')); END IF;
  IF p_skill IS NULL OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(public.capacity_plan_cfg() -> 'skills') WHERE value ->> 'code' = p_skill) THEN
    errs := errs || jsonb_build_array(jsonb_build_object('path', '/skill_code', 'code', 'invalid', 'message', 'A skill of the capacity plan.')); END IF;
  IF NOT p_mode IN ('hours', 'percentages') THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/mode', 'code', 'invalid', 'message', 'hours or percentages.')); END IF;
  IF p_mode = 'hours' AND (p_hours IS NULL OR p_hours <= 0 OR p_hours > 10000) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/hours', 'code', 'out_of_range', 'message', 'Hours above 0 and up to 10000.')); END IF;
  IF p_mode = 'percentages' AND (p_pct IS NULL OR p_pct NOT BETWEEN 1 AND 100) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/pct', 'code', 'out_of_range', 'message', 'A whole percentage from 1 to 100.')); END IF;
  IF p_start IS NULL OR p_end IS NULL OR p_end < p_start OR p_end - p_start > 365 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/end_date', 'code', 'invalid', 'message', 'A dated span of at most 366 days, ending on or after it starts.')); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 1000 characters.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  qual := public.pmo_alloc_qualification_guard(p_person, p_skill, p_end, p_start);
  INSERT INTO public.pmo_allocations (site_id, region_id, person_id, person_name, skill_code, mode, hours, pct, start_date, end_date, note, requested_by)
    VALUES (p_site, site.region_id, p_person, nm, p_skill, p_mode, CASE WHEN p_mode = 'hours' THEN p_hours END, CASE WHEN p_mode = 'percentages' THEN p_pct END, p_start, p_end, nullif(btrim(coalesce(p_note, '')), ''), actor)
    RETURNING id INTO aid;
  extra := jsonb_build_object('person_id', p_person, 'person_name', nm, 'mode', p_mode, 'hours', p_hours, 'pct', p_pct, 'start_date', p_start, 'end_date', p_end);
  loads := public.pmo_alloc_loads(site.region_id, p_start, p_end, extra);
  SELECT coalesce(jsonb_agg(v ORDER BY (v ->> 'week')), '[]'::jsonb) INTO would
    FROM jsonb_array_elements(loads) v WHERE v ->> 'status' = 'over'
      AND ((p_person IS NOT NULL AND (v ->> 'person_id')::uuid = p_person) OR (p_person IS NULL AND v ->> 'person_name' = nm));
  PERFORM public.log_audit_write('pmo_allocation_request', 'pmo_allocation', aid::text, NULL,
    jsonb_build_object('site_id', p_site, 'person_id', p_person, 'skill_code', p_skill, 'mode', p_mode, 'start_date', p_start, 'end_date', p_end, 'qualification', qual), NULL);
  PERFORM public.pmo_alloc_qualification_notify(p_person, p_skill, qual, site.region_id, actor);
  RETURN jsonb_build_object('id', aid, 'version', 1, 'status', 'requested', 'would_conflict', would,
    'qualification', qual, 'qualification_warning', coalesce((qual ->> 'warning')::boolean, false));
END $$;

-- Commit a request: only a lead, never the requester, and never while any week of the span is over-allocated.
CREATE OR REPLACE FUNCTION public.pmo_alloc_commit(p_id uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  wr int[]; actor uuid := public.app_actor(); a public.pmo_allocations%ROWTYPE; extra jsonb; loads jsonb; over jsonb; qual jsonb;
BEGIN
  wr := public.pmo_alloc_scope(true);
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF wr IS NOT NULL AND NOT (a.region_id = ANY (wr)) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This allocation belongs to another region.')); END IF;
  IF a.status <> 'requested' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a requested allocation is committed.')); END IF;
  IF p_version IS NULL OR p_version <> a.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The allocation changed since it was read.')); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.')))); END IF;
  IF a.requested_by = actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'The requester cannot commit an own request.')); END IF;
  qual := public.pmo_alloc_qualification_guard(a.person_id, a.skill_code, a.end_date, a.start_date);
  extra := jsonb_build_object('person_id', a.person_id, 'person_name', a.person_name, 'mode', a.mode, 'hours', a.hours, 'pct', a.pct, 'start_date', a.start_date, 'end_date', a.end_date);
  loads := public.pmo_alloc_loads(a.region_id, a.start_date, a.end_date, extra);
  SELECT coalesce(jsonb_agg(v ORDER BY (v ->> 'week')), '[]'::jsonb) INTO over
    FROM jsonb_array_elements(loads) v WHERE v ->> 'status' = 'over'
      AND ((a.person_id IS NOT NULL AND (v ->> 'person_id')::uuid = a.person_id) OR (a.person_id IS NULL AND v ->> 'person_name' = coalesce(a.person_name, '')));
  IF jsonb_array_length(over) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/commit', 'code', 'conflict_over_allocated', 'message', 'Over-allocated weeks remain; resolve the conflict first.')), 'conflicts', over)); END IF;
  UPDATE public.pmo_allocations SET status = 'committed', decision_reason = btrim(p_reason), decided_by = actor, decided_at = now(), version = version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_allocation_commit', 'pmo_allocation', p_id::text, jsonb_build_object('status', 'requested'),
    jsonb_build_object('status', 'committed', 'qualification', qual), btrim(p_reason));
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id;
  PERFORM public.pmo_alloc_notify(a, 'Allocation committed');
  PERFORM public.pmo_alloc_qualification_notify(a.person_id, a.skill_code, qual, a.region_id, a.requested_by);
  RETURN public.pmo_alloc_row_json(a) || jsonb_build_object('qualification', qual,
    'qualification_warning', coalesce((qual ->> 'warning')::boolean, false));
END $$;

-- Release committed capacity back, or cancel a request. Both need a lead, a version and a reason.
CREATE OR REPLACE FUNCTION public.pmo_alloc_release(p_id uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE wr int[]; actor uuid := public.app_actor(); a public.pmo_allocations%ROWTYPE;
BEGIN
  wr := public.pmo_alloc_scope(true);
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF wr IS NOT NULL AND NOT (a.region_id = ANY (wr)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF a.status <> 'committed' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a committed allocation is released.')); END IF;
  IF p_version IS NULL OR p_version <> a.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The allocation changed since it was read.')); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.')))); END IF;
  UPDATE public.pmo_allocations SET status = 'released', decision_reason = btrim(p_reason), decided_by = actor, decided_at = now(), version = version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_allocation_release', 'pmo_allocation', p_id::text, jsonb_build_object('status', 'committed'), jsonb_build_object('status', 'released'), btrim(p_reason));
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id;
  PERFORM public.pmo_alloc_notify(a, 'Allocation released');
  RETURN public.pmo_alloc_row_json(a);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_alloc_cancel(p_id uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE wr int[]; actor uuid := public.app_actor(); a public.pmo_allocations%ROWTYPE;
BEGIN
  wr := public.pmo_alloc_scope(true);
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF wr IS NOT NULL AND NOT (a.region_id = ANY (wr)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF a.status <> 'requested' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a requested allocation is cancelled.')); END IF;
  IF p_version IS NULL OR p_version <> a.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The allocation changed since it was read.')); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.')))); END IF;
  UPDATE public.pmo_allocations SET status = 'cancelled', decision_reason = btrim(p_reason), decided_by = actor, decided_at = now(), version = version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_allocation_cancel', 'pmo_allocation', p_id::text, jsonb_build_object('status', 'requested'), jsonb_build_object('status', 'cancelled'), btrim(p_reason));
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id;
  PERFORM public.pmo_alloc_notify(a, 'Allocation cancelled');
  RETURN public.pmo_alloc_row_json(a);
END $$;

-- Resolve a conflict: move the dates, reduce the hours or percentage, or reassign the person. The decision is applied by the system; a
-- committed allocation must come out with no over-allocated week left, or the resolve is refused with the weeks that remain.
CREATE OR REPLACE FUNCTION public.pmo_alloc_resolve(p_id uuid, p_version integer, p_action text, p_start date, p_end date, p_hours numeric, p_pct integer, p_person uuid, p_person_name text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  wr int[]; actor uuid := public.app_actor(); a public.pmo_allocations%ROWTYPE; errs jsonb := '[]'::jsonb;
  n_start date; n_end date; n_hours numeric; n_pct int;
  n_person uuid; n_name text; extra jsonb; loads jsonb; over jsonb; qual jsonb;
BEGIN
  wr := public.pmo_alloc_scope(true);
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  n_start := a.start_date; n_end := a.end_date; n_hours := a.hours; n_pct := a.pct; n_person := a.person_id; n_name := a.person_name;
  IF wr IS NOT NULL AND NOT (a.region_id = ANY (wr)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF a.status NOT IN ('requested', 'committed') THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a requested or committed allocation is resolved.')); END IF;
  IF p_version IS NULL OR p_version <> a.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The allocation changed since it was read.')); END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) NOT BETWEEN 3 AND 1000 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.')); END IF;
  IF NOT p_action IN ('move', 'reduce', 'reassign') THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/action', 'code', 'invalid', 'message', 'move, reduce or reassign.')); END IF;
  IF p_action = 'move' THEN
    IF p_start IS NULL OR p_end IS NULL OR p_end < p_start OR p_end - p_start > 365 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/end_date', 'code', 'invalid', 'message', 'A dated span of at most 366 days, ending on or after it starts.')); ELSE n_start := p_start; n_end := p_end; END IF;
  ELSIF p_action = 'reduce' THEN
    IF a.mode = 'hours' AND (p_hours IS NULL OR p_hours <= 0 OR p_hours > 10000) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/hours', 'code', 'out_of_range', 'message', 'Hours above 0 and up to 10000.')); ELSE n_hours := p_hours; END IF;
    IF a.mode = 'percentages' AND (p_pct IS NULL OR p_pct NOT BETWEEN 1 AND 100) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/pct', 'code', 'out_of_range', 'message', 'A whole percentage from 1 to 100.')); ELSE n_pct := p_pct; END IF;
  ELSIF p_action = 'reassign' THEN
    IF p_person IS NULL AND (p_person_name IS NULL OR char_length(btrim(p_person_name)) NOT BETWEEN 1 AND 120) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/person_id', 'code', 'required', 'message', 'A resolve names its person.'));
    ELSIF p_person IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_person) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/person_id', 'code', 'invalid', 'message', 'Not a person.'));
    ELSE n_person := p_person; n_name := nullif(btrim(coalesce(p_person_name, '')), ''); END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  qual := public.pmo_alloc_qualification_guard(n_person, a.skill_code, n_end, n_start);
  IF a.status = 'committed' THEN
    extra := jsonb_build_object('person_id', n_person, 'person_name', n_name, 'mode', a.mode, 'hours', n_hours, 'pct', n_pct, 'start_date', n_start, 'end_date', n_end);
    loads := public.pmo_alloc_loads(a.region_id, n_start, n_end, extra, p_id);
    SELECT coalesce(jsonb_agg(v ORDER BY (v ->> 'week')), '[]'::jsonb) INTO over
      FROM jsonb_array_elements(loads) v WHERE v ->> 'status' = 'over'
        AND ((n_person IS NOT NULL AND (v ->> 'person_id')::uuid = n_person) OR (n_person IS NULL AND v ->> 'person_name' = coalesce(n_name, '')));
    IF jsonb_array_length(over) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/resolve', 'code', 'conflict_over_allocated', 'message', 'Over-allocated weeks remain after this resolve.')), 'conflicts', over)); END IF;
  END IF;
  UPDATE public.pmo_allocations SET start_date = n_start, end_date = n_end, hours = CASE WHEN mode = 'hours' THEN n_hours END,
    pct = CASE WHEN mode = 'percentages' THEN n_pct END, person_id = n_person, person_name = n_name,
    decision_reason = btrim(p_reason), decided_by = actor, decided_at = now(), version = version + 1, updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_allocation_resolve', 'pmo_allocation', p_id::text,
    jsonb_build_object('action', p_action, 'start_date', a.start_date, 'end_date', a.end_date, 'hours', a.hours, 'pct', a.pct, 'person_id', a.person_id),
    jsonb_build_object('action', p_action, 'start_date', n_start, 'end_date', n_end, 'hours', n_hours, 'pct', n_pct, 'person_id', n_person, 'qualification', qual), btrim(p_reason));
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id;
  PERFORM public.pmo_alloc_notify(a, 'Allocation resolved');
  PERFORM public.pmo_alloc_qualification_notify(a.person_id, a.skill_code, qual, a.region_id, a.requested_by);
  RETURN public.pmo_alloc_row_json(a) || jsonb_build_object('qualification', qual,
    'qualification_warning', coalesce((qual ->> 'warning')::boolean, false));
END $$;

-- List allocations in the caller's regions, with the filters the screen needs.
CREATE OR REPLACE FUNCTION public.pmo_alloc_list(p_region integer, p_status text, p_person uuid, p_site uuid, p_from date, p_to date) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; wr int[]; can boolean := true; items jsonb;
BEGIN
  regs := public.pmo_alloc_scope(false);
  BEGIN
    wr := public.pmo_alloc_scope(true);
  EXCEPTION WHEN OTHERS THEN can := false;
  END;
  IF p_region IS NOT NULL AND regs IS NOT NULL AND NOT (p_region = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_status IS NOT NULL AND NOT p_status IN ('requested', 'committed', 'released', 'cancelled') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'requested, committed, released or cancelled.')))); END IF;
  SELECT coalesce(jsonb_agg(public.pmo_alloc_row_json(a) ORDER BY a.updated_at DESC, a.id), '[]'::jsonb) INTO items
    FROM public.pmo_allocations a
   WHERE a.removed_at IS NULL AND (regs IS NULL OR a.region_id = ANY (regs))
     AND (p_region IS NULL OR a.region_id = p_region)
     AND (p_status IS NULL OR a.status = p_status)
     AND (p_person IS NULL OR a.person_id = p_person)
     AND (p_site IS NULL OR a.site_id = p_site)
     AND (p_from IS NULL OR a.end_date >= p_from)
     AND (p_to IS NULL OR a.start_date <= p_to);
  RETURN jsonb_build_object('items', items, 'can_write', can, 'settings', public.pmo_allocation_cfg());
END $$;

CREATE OR REPLACE FUNCTION public.pmo_alloc_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; a public.pmo_allocations%ROWTYPE;
BEGIN
  regs := public.pmo_alloc_scope(false);
  SELECT * INTO a FROM public.pmo_allocations WHERE id = p_id AND removed_at IS NULL;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF regs IS NOT NULL AND NOT (a.region_id = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  RETURN public.pmo_alloc_row_json(a);
END $$;


-- The allocations of the caller's regions as CSV (the same scope and filters as the list), for download.
CREATE OR REPLACE FUNCTION public.pmo_alloc_export(p_region integer, p_status text) RETURNS text
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; body text;
BEGIN
  regs := public.pmo_alloc_scope(false);
  IF p_region IS NOT NULL AND regs IS NOT NULL AND NOT (p_region = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_status IS NOT NULL AND NOT p_status IN ('requested', 'committed', 'released', 'cancelled') THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'requested, committed, released or cancelled.')))); END IF;
  SELECT coalesce(string_agg(line, E'\n' ORDER BY ord), '') INTO body FROM (
    SELECT 0 AS ord, 'id,site_code,region_id,person_name,skill_code,mode,hours,pct,start_date,end_date,status,version,expired' AS line
    UNION ALL
    SELECT 1, a.id::text || ',' || coalesce(s.site_code, '') || ',' || a.region_id::text || ',"' ||
           replace(coalesce(a.person_name, u.display_name, ''), '"', '""') || '",' || a.skill_code || ',' || a.mode || ',' ||
           coalesce(a.hours::text, '') || ',' || coalesce(a.pct::text, '') || ',' || a.start_date::text || ',' || a.end_date::text || ',' ||
           a.status || ',' || a.version::text || ',' ||
           (a.status = 'requested' AND a.created_at < now() - ((public.pmo_allocation_cfg() ->> 'request_ttl_days')::int || ' days')::interval)::text
      FROM public.pmo_allocations a JOIN public.sites s ON s.id = a.site_id LEFT JOIN public.users u ON u.id = a.person_id
     WHERE a.removed_at IS NULL AND (regs IS NULL OR a.region_id = ANY (regs))
       AND (p_region IS NULL OR a.region_id = p_region) AND (p_status IS NULL OR a.status = p_status)) x;
  RETURN body || E'\n';
END $$;

-- Skills matching for one person and one skill: the skill in the capacity plan, and the person's Competencies rows (8616) with their level and
-- whether the certificate is still valid. A direct match is a competency code equal to the skill code (case-insensitive).
CREATE OR REPLACE FUNCTION public.pmo_alloc_skills(p_person uuid, p_skill text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  regs int[]; u public.users%ROWTYPE; emp text; in_plan boolean; skill_name text; comps jsonb; direct boolean := false; best text; alts jsonb;
BEGIN
  regs := public.pmo_alloc_scope(false);
  SELECT * INTO u FROM public.users WHERE id = p_person;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  emp := u.employee_id;
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(public.capacity_plan_cfg() -> 'skills') WHERE value ->> 'code' = p_skill) INTO in_plan;
  SELECT value ->> 'name_en' INTO skill_name FROM jsonb_array_elements(public.capacity_plan_cfg() -> 'skills') WHERE value ->> 'code' = p_skill LIMIT 1;
  SELECT coalesce(jsonb_agg(jsonb_build_object('competency', r.data ->> 'competency', 'level', r.data ->> 'competency_level',
           'assessed_date', r.data ->> 'assessed_date', 'expiry_date', r.data ->> 'expiry_date', 'certificate_no', r.data ->> 'certificate_no', 'proof_ref', r.data ->> 'proof_ref', 'certificate_code', coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no'), 'certificate_name', coalesce(r.data ->> 'certificate_name', r.data ->> 'certificate'), 'evidence_ref', coalesce(r.data ->> 'evidence_ref', r.data ->> 'proof_ref', r.data ->> 'document_ref'), 'certificate_code', coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no'), 'evidence_ref', coalesce(r.data ->> 'evidence_ref', r.data ->> 'proof_ref'),
           'expired', CASE WHEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN (r.data ->> 'expiry_date')::date < public.cal_today() ELSE false END)
         ORDER BY (r.data ->> 'expiry_date') DESC NULLS LAST), '[]'::jsonb) INTO comps
    FROM public.register_records r
   WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
     AND ((r.data ->> 'holder_user') = p_person::text OR (emp IS NOT NULL AND (r.data ->> 'employee_no') = emp));
  SELECT EXISTS (SELECT 1 FROM jsonb_array_elements(comps) c WHERE lower(c ->> 'competency') = lower(p_skill)) INTO direct;
  SELECT c ->> 'level' INTO best FROM jsonb_array_elements(comps) c
   WHERE lower(c ->> 'competency') = lower(p_skill) AND NOT coalesce((c ->> 'expired')::boolean, false)
     AND (c ->> 'level') IN ('Trainer', 'Advanced', 'Practitioner', 'Awareness')
   ORDER BY CASE c ->> 'level' WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3 WHEN 'Practitioner' THEN 2 ELSE 1 END DESC LIMIT 1;
  -- Eligible alternatives: other holders of this competency whose
  -- qualification has not expired (the service re-checks validity through
  -- the allocation end), best level first. An expired holder never appears.
  SELECT coalesce(jsonb_agg(jsonb_build_object('person_id', x.person_id, 'person_name', x.person_name,
           'level', x.level, 'valid_until', x.valid_until, 'certificate_no', x.certificate_no, 'proof_ref', x.proof_ref, 'certificate_code', x.certificate_code, 'evidence_ref', x.evidence_ref)
         ORDER BY CASE x.level WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3 WHEN 'Practitioner' THEN 2 ELSE 1 END DESC,
                  x.valid_until DESC NULLS FIRST, x.person_name), '[]'::jsonb) INTO alts
    FROM (SELECT DISTINCT ON (coalesce(hu.id, eu.id)) coalesce(hu.id, eu.id) AS person_id,
                 coalesce(hu.display_name, eu.display_name) AS person_name,
                 r.data ->> 'competency_level' AS level,
                 r.data ->> 'certificate_no' AS certificate_no, r.data ->> 'proof_ref' AS proof_ref, coalesce(r.data ->> 'certificate_code', r.data ->> 'certificate_no') AS certificate_code, coalesce(r.data ->> 'evidence_ref', r.data ->> 'proof_ref') AS evidence_ref,
                 CASE WHEN (r.data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN r.data ->> 'expiry_date' END AS valid_until
            FROM public.register_records r
            LEFT JOIN public.users hu ON (r.data ->> 'holder_user') ~ '^[0-9a-fA-F-]{36}$' AND hu.id = (r.data ->> 'holder_user')::uuid
            LEFT JOIN public.users eu ON eu.employee_id IS NOT NULL AND eu.employee_id = (r.data ->> 'employee_no')
           WHERE r.register_key = 'staff_competencies' AND r.is_current AND r.state = 'approved'
             AND lower(coalesce(r.data ->> 'competency', '')) = lower(p_skill)
             AND coalesce(hu.id, eu.id) IS NOT NULL AND coalesce(hu.id, eu.id) <> p_person
             AND ((r.data ->> 'expiry_date') !~ '^\d{4}-\d{2}-\d{2}$'
                  OR (r.data ->> 'expiry_date')::date >= public.cal_today())
           ORDER BY coalesce(hu.id, eu.id),
                    CASE r.data ->> 'competency_level' WHEN 'Trainer' THEN 4 WHEN 'Advanced' THEN 3 WHEN 'Practitioner' THEN 2 ELSE 1 END DESC,
                    (r.data ->> 'expiry_date') DESC NULLS FIRST
           LIMIT 50) x;
  RETURN jsonb_build_object('person_id', p_person, 'person_name', u.display_name, 'employee_no', emp,
    'skill_code', p_skill, 'skill_name', skill_name, 'in_plan', in_plan,
    'competencies', comps, 'direct_match', direct, 'best_level', best, 'alternatives', alts);
END $$;

-- The allocation simulation. Read only. Committed allocations plus the proposals, per person and week, against the person's weekly capacity.
-- Nothing is stored by a run, and a run never applies anything.
CREATE OR REPLACE FUNCTION public.pmo_alloc_simulate(p_alloc jsonb, p_region integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  regs int[]; errs jsonb; cfg jsonb := public.pmo_allocation_cfg(); from_d date := public.cal_today();
  to_d date := public.cal_today() + ((cfg ->> 'simulation_weeks')::int * 7);
  base jsonb; res jsonb;
BEGIN
  regs := public.pmo_alloc_scope(false);
  errs := public.pmo_alloc_proposal_errors(p_alloc);
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF p_region IS NOT NULL AND regs IS NOT NULL AND NOT (p_region = ANY (regs)) THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_region IS NOT NULL THEN
    IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_alloc, '[]'::jsonb)) x WHERE (x ->> 'site_id') IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM public.sites s WHERE s.id = (x ->> 'site_id')::uuid AND s.region_id = p_region)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/region_id', 'code', 'invalid', 'message', 'Every proposed site is in the simulated region.'))));
    END IF;
  END IF;
  base := public.pmo_alloc_loads(p_region, from_d, to_d, NULL);
  -- The reported table is the committed load plus every proposal at once: the committed rows plus the sum of the proposal shares of each week.
  WITH prop AS (
    SELECT (x ->> 'person_id')::uuid AS person_id, x ->> 'person_name' AS person_name,
           public.pmo_alloc_week_monday(d.w) AS week,
           public.pmo_alloc_weekly_hours(x ->> 'mode', (x ->> 'hours')::numeric, (x ->> 'pct')::int,
             (x ->> 'start_date')::date, (x ->> 'end_date')::date, (x ->> 'person_id')::uuid) AS weekly
      FROM jsonb_array_elements(coalesce(p_alloc, '[]'::jsonb)) x
      JOIN LATERAL (SELECT generate_series(public.pmo_alloc_week_monday(greatest((x ->> 'start_date')::date, from_d)),
                                           public.pmo_alloc_week_monday(least((x ->> 'end_date')::date, to_d)), interval '7 days')::date AS w) d ON true
  ), merged AS (
    SELECT b.person_id, b.person_name, b.week, b.capacity_hours,
           round((b.allocated_hours::numeric + coalesce(p.added, 0)), 2) AS allocated,
           round(((b.allocated_hours::numeric + coalesce(p.added, 0)) / b.capacity_hours * 100)) AS load_pct
      FROM (SELECT (v ->> 'person_id')::uuid AS person_id, v ->> 'person_name' AS person_name, (v ->> 'week')::date AS week,
                   (v ->> 'capacity_hours')::int AS capacity_hours, (v ->> 'allocated_hours')::numeric AS allocated_hours FROM jsonb_array_elements(base) v) b
      LEFT JOIN (SELECT person_id, person_name, week, sum(weekly) AS added FROM prop GROUP BY person_id, CASE WHEN person_id IS NULL THEN person_name END, person_name, week) p
        ON p.person_id IS NOT DISTINCT FROM b.person_id AND (b.person_id IS NOT NULL OR p.person_name = b.person_name) AND p.week = b.week
    UNION ALL
    SELECT p.person_id, coalesce(max(p.person_name), max(u.display_name), p.person_id::text), p.week,
           public.pmo_alloc_person_weekly_hours(p.person_id), round(sum(p.weekly), 2),
           round(sum(p.weekly) / public.pmo_alloc_person_weekly_hours(p.person_id) * 100)
      FROM prop p LEFT JOIN public.users u ON u.id = p.person_id
     WHERE NOT EXISTS (SELECT 1 FROM jsonb_array_elements(base) v WHERE (v ->> 'person_id')::uuid IS NOT DISTINCT FROM p.person_id AND (p.person_id IS NOT NULL OR (v ->> 'person_name') = p.person_name) AND (v ->> 'week')::date = p.week)
     GROUP BY p.person_id, CASE WHEN p.person_id IS NULL THEN p.person_name END, p.week
  )
  SELECT jsonb_build_object(
    'as_of', from_d, 'region_id', p_region, 'weeks', (cfg ->> 'simulation_weeks')::int, 'proposals', jsonb_array_length(coalesce(p_alloc, '[]'::jsonb)),
    'totals', jsonb_build_object('people', (SELECT count(DISTINCT coalesce(m2.person_id::text, '') || '|' || coalesce(m2.person_name, '')) FROM merged m2),
      'over', count(*) FILTER (WHERE load_pct > (cfg ->> 'over_allocation_pct')::int),
      'tight', count(*) FILTER (WHERE load_pct > 85 AND load_pct <= (cfg ->> 'over_allocation_pct')::int), 'ok', count(*) FILTER (WHERE load_pct <= 85)),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('person_id', m.person_id, 'person_name', m.person_name, 'week', m.week,
        'capacity_hours', m.capacity_hours, 'allocated_hours', m.allocated, 'load_pct', m.load_pct,
        'status', CASE WHEN m.load_pct > (cfg ->> 'over_allocation_pct')::int THEN 'over' WHEN m.load_pct > 85 THEN 'tight' ELSE 'ok' END)
        ORDER BY m.load_pct DESC, m.week, m.person_name) FROM merged m), '[]'::jsonb))
    INTO res FROM merged;
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_alloc_simulations_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; wr int[]; can boolean := true; items jsonb;
BEGIN
  regs := public.pmo_alloc_scope(false);
  BEGIN
    wr := public.pmo_alloc_scope(true);
  EXCEPTION WHEN OTHERS THEN can := false;
  END;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'note', s.note, 'region_id', s.region_id,
           'version', s.version, 'proposals', (SELECT count(*) FROM public.pmo_allocation_simulation_items x WHERE x.simulation_id = s.id), 'summary', s.last_summary,
           'created_by_name', u.display_name, 'created_at', s.created_at, 'updated_at', s.updated_at) ORDER BY s.updated_at DESC, s.id), '[]'::jsonb)
    INTO items FROM public.pmo_allocation_simulations s LEFT JOIN public.users u ON u.id = s.created_by
   WHERE s.removed_at IS NULL AND (regs IS NULL OR s.region_id = ANY (regs));
  RETURN jsonb_build_object('items', items, 'can_write', can);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_alloc_simulation_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE regs int[]; s public.pmo_allocation_simulations%ROWTYPE;
BEGIN
  regs := public.pmo_alloc_scope(false);
  SELECT * INTO s FROM public.pmo_allocation_simulations WHERE id = p_id AND removed_at IS NULL AND (regs IS NULL OR region_id = ANY (regs));
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', s.id, 'name', s.name, 'note', s.note, 'region_id', s.region_id, 'version', s.version, 'summary', s.last_summary,
    'created_at', s.created_at, 'updated_at', s.updated_at,
    'proposal_list', coalesce((SELECT jsonb_agg(x.params ORDER BY x.pos) FROM public.pmo_allocation_simulation_items x WHERE x.simulation_id = s.id), '[]'::jsonb));
END $$;

-- Create (p_id NULL) or update a saved simulation. p_version is the version the caller read (required on update; a mismatch is precondition_failed).
CREATE OR REPLACE FUNCTION public.pmo_alloc_simulation_save(p_id uuid, p_name text, p_note text, p_region integer, p_alloc jsonb, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor(); wr int[]; nm text := btrim(coalesce(p_name, '')); errs jsonb := '[]'::jsonb; sid uuid; ver int; prop jsonb := coalesce(p_alloc, '[]'::jsonb);
  cur public.pmo_allocation_simulations%ROWTYPE; run jsonb; summ jsonb; i int := 0; a jsonb;
BEGIN
  wr := public.pmo_alloc_scope(true);
  IF char_length(nm) NOT BETWEEN 1 AND 120 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/name', 'code', 'invalid', 'message', 'A name of 1 to 120 characters.')); END IF;
  IF p_note IS NOT NULL AND char_length(p_note) > 1000 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/note', 'code', 'invalid', 'message', 'At most 1000 characters.')); END IF;
  errs := errs || public.pmo_alloc_proposal_errors(prop);
  IF jsonb_typeof(prop) = 'array' AND jsonb_array_length(prop) = 0 THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/proposals', 'code', 'required', 'message', 'At least one proposal.')); END IF;
  IF p_region IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.regions WHERE id = p_region) THEN errs := errs || jsonb_build_array(jsonb_build_object('path', '/region_id', 'code', 'invalid', 'message', 'Not a region.')); END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  IF wr IS NOT NULL AND (p_region IS NULL OR NOT (p_region = ANY (wr))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'A lead saves a simulation for one of the regions of the reassign grant.'));
  END IF;
  run := public.pmo_alloc_simulate(prop, p_region);
  summ := jsonb_build_object('as_of', run -> 'as_of', 'proposals', run -> 'proposals', 'people', run #> '{totals,people}',
                             'over', run #> '{totals,over}', 'tight', run #> '{totals,tight}', 'ok', run #> '{totals,ok}');
  IF p_id IS NULL THEN
    INSERT INTO public.pmo_allocation_simulations (name, note, region_id, last_summary, created_by, updated_by)
      VALUES (nm, nullif(btrim(coalesce(p_note, '')), ''), p_region, summ, actor, actor) RETURNING id, version INTO sid, ver;
  ELSE
    SELECT * INTO cur FROM public.pmo_allocation_simulations WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
    IF wr IS NOT NULL AND (cur.region_id IS NULL OR NOT (cur.region_id = ANY (wr))) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This simulation belongs to another region.')); END IF;
    IF p_version IS NULL OR p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The simulation changed since it was read.')); END IF;
    UPDATE public.pmo_allocation_simulations SET name = nm, note = nullif(btrim(coalesce(p_note, '')), ''), region_id = p_region, last_summary = summ,
           version = version + 1, updated_by = actor, updated_at = now() WHERE id = p_id RETURNING id, version INTO sid, ver;
    DELETE FROM public.pmo_allocation_simulation_items WHERE simulation_id = sid;
  END IF;
  FOR a IN SELECT value FROM jsonb_array_elements(prop) LOOP
    i := i + 1;
    INSERT INTO public.pmo_allocation_simulation_items (simulation_id, pos, kind, params) VALUES (sid, i, 'allocation', a);
  END LOOP;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'pmo_allocation_simulation_create' ELSE 'pmo_allocation_simulation_update' END, 'pmo_allocation_simulation', sid::text, NULL,
            jsonb_build_object('name', nm, 'proposals', i, 'region_id', p_region), NULL);
  RETURN jsonb_build_object('id', sid, 'version', ver, 'summary', summ);
END $$;

CREATE OR REPLACE FUNCTION public.pmo_alloc_simulation_hide(p_id uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE wr int[]; s public.pmo_allocation_simulations%ROWTYPE;
BEGIN
  wr := public.pmo_alloc_scope(true);
  SELECT * INTO s FROM public.pmo_allocation_simulations WHERE id = p_id AND removed_at IS NULL FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF wr IS NOT NULL AND (s.region_id IS NULL OR NOT (s.region_id = ANY (wr))) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This simulation belongs to another region.')); END IF;
  UPDATE public.pmo_allocation_simulations SET removed_at = now(), updated_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('pmo_allocation_simulation_hide', 'pmo_allocation_simulation', p_id::text, jsonb_build_object('name', s.name), NULL, NULL);
END $$;

-- Data reset coverage (0152): all three tables go with the plan freezes (sites part); the items before the simulations, all before the freezes they may name.
-- data_reset_plan() and data_reset_core are patched in place, once, and raise when their anchor is gone (the 0621 and 1181 pattern).
DO $$
DECLARE def text; anchor text := '(''plan_freeze_rows'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_allocations''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the plan_freeze_rows anchor was not found'; END IF;
    def := replace(def, anchor, anchor || ', (''pmo_allocation_simulation_items'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_allocation_simulations'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_allocations'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_qualification_exemptions'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
    EXECUTE def;
  END IF;
END $$;
DO $$
DECLARE r record; def text; marker text := '''plan_freeze_rows'', ''plan_freezes'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('pmo_allocations' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''pmo_allocation_simulation_items'', ''pmo_allocation_simulations'', ''pmo_allocations'', ''pmo_qualification_exemptions'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the plan_freeze_rows entry was not found'; END IF;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.pmo_allocations, public.pmo_allocation_simulations, public.pmo_allocation_simulation_items, public.pmo_qualification_exemptions TO pmis_definer;
GRANT SELECT, DELETE ON public.pmo_allocations, public.pmo_allocation_simulations, public.pmo_allocation_simulation_items, public.pmo_qualification_exemptions TO pmis_reset_owner;
GRANT SELECT ON public.sites, public.users, public.regions, public.settings, public.register_records TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_alloc_scope(boolean)', 'pmo_alloc_person_weekly_hours(uuid)', 'pmo_alloc_week_monday(date)',
                           'pmo_alloc_weekly_hours(text,numeric,integer,date,date,uuid)', 'pmo_alloc_proposal_errors(jsonb)',
                           'pmo_alloc_loads(integer,date,date,jsonb,uuid)', 'pmo_alloc_conflicts(integer,date,date)',
                           'pmo_alloc_row_json(pmo_allocations)',
                           'pmo_alloc_request(uuid,uuid,text,text,text,numeric,integer,date,date,text)',
                           'pmo_alloc_commit(uuid,integer,text)', 'pmo_alloc_release(uuid,integer,text)', 'pmo_alloc_cancel(uuid,integer,text)',
                           'pmo_alloc_resolve(uuid,integer,text,date,date,numeric,integer,uuid,text,text)',
                           'pmo_alloc_list(integer,text,uuid,uuid,date,date)', 'pmo_alloc_get(uuid)', 'pmo_alloc_skills(uuid,text)',
                           'pmo_alloc_simulate(jsonb,integer)', 'pmo_alloc_simulations_json()', 'pmo_alloc_simulation_get(uuid)',
                           'pmo_alloc_simulation_save(uuid,text,text,integer,jsonb,integer)', 'pmo_alloc_simulation_hide(uuid)',
                           'pmo_alloc_notify(pmo_allocations,text)', 'pmo_alloc_export(integer,text)', 'pmo_alloc_qualification_guard(uuid,text,date,date)', 'pmo_alloc_qualification_notify(uuid,text,jsonb,integer,uuid)', 'pmo_qual_exemption_grant(uuid,text,text,text,date,date)', 'pmo_qual_exemption_revoke(uuid,text)', 'pmo_qual_exemptions_list()', 'pmo_alloc_qualification_gaps(date)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_alloc_conflicts(integer, date, date),
      public.pmo_alloc_request(uuid, uuid, text, text, text, numeric, integer, date, date, text),
      public.pmo_alloc_commit(uuid, integer, text), public.pmo_alloc_release(uuid, integer, text), public.pmo_alloc_cancel(uuid, integer, text),
      public.pmo_alloc_resolve(uuid, integer, text, date, date, numeric, integer, uuid, text, text),
      public.pmo_alloc_list(integer, text, uuid, uuid, date, date), public.pmo_alloc_get(uuid), public.pmo_alloc_skills(uuid, text),
      public.pmo_alloc_simulate(jsonb, integer), public.pmo_alloc_simulations_json(), public.pmo_alloc_simulation_get(uuid),
      public.pmo_alloc_simulation_save(uuid, text, text, integer, jsonb, integer), public.pmo_alloc_simulation_hide(uuid),
      public.pmo_alloc_export(integer, text), public.pmo_qual_exemption_grant(uuid, text, text, text, date, date), public.pmo_qual_exemption_revoke(uuid, text), public.pmo_qual_exemptions_list(), public.pmo_alloc_qualification_gaps(date) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_alloc_scope(boolean), public.pmo_alloc_person_weekly_hours(uuid), public.pmo_alloc_week_monday(date),
      public.pmo_alloc_weekly_hours(text, numeric, integer, date, date, uuid), public.pmo_alloc_proposal_errors(jsonb),
      public.pmo_alloc_loads(integer, date, date, jsonb, uuid), public.pmo_alloc_row_json(pmo_allocations),
      public.pmo_alloc_notify(pmo_allocations, text) FROM pmis_app;
    REVOKE ALL ON public.pmo_allocations, public.pmo_allocation_simulations, public.pmo_allocation_simulation_items, public.pmo_qualification_exemptions FROM sham_app, pmis_app;
  END IF;
END $$;


-- Register the allocation kind in the notification catalogue (one governed
-- type) by patching notif_catalogue() in place (the 9885 pattern), so later
-- catalogue patchers still find the end of the type list. Ord 75.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''pmo_allocation_decided''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (75, ''pmo_allocation_decided'', ''approvals'', ''Allocation decision'', ''قرار التخصيص'', ''pmo_allocation'', ARRAY[''affected_user''], false, false, false, false)' || anchor);
  END IF;
END $$;

INSERT INTO nav_item_catalogue (key, default_group, ord, added_in) VALUES
  ('pmo_allocation', 'work', 268, '9669')
ON CONFLICT (key) DO NOTHING;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_allocation_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.allocation', 'read', 'pmo_allocation_state', 'write', 'admin_set_pmo_allocation', 'audit', jsonb_build_array('pmo_allocation_update')),
        'PMO allocation: dated allocations by hours or percentages, skills matching, request-and-commit, conflict resolution and simulation (migration 9669).');

-- Engine F (10920): one decision record. Guarded so this carrier also applies before 10920 merges;
-- merge order is 10920 first, then this carrier attaches its area trigger.
DO $$ BEGIN
  IF to_regprocedure('public.approval_engine_attach(text)') IS NOT NULL THEN
    PERFORM public.approval_engine_attach('allocation');
  END IF;
END $$;
