-- 12222_initiation_resource_persisted: persisted initiation Resource/Team/Competence AI drafts + stored settings completion
-- (Ahmed, 2026-12-14). Mirror: db/sql/12222_initiation_resource_persisted.sql (byte-identical).

-- One initiation AI-draft store for every initiation slice (risk, resource,
-- quality, communications): the same idempotent core is carried by each
-- carrier under its own migration number (ai48 precedent); merging a second
-- carrier re-runs CREATE IF NOT EXISTS / OR REPLACE only. No parallel
-- engine: one table, one lifecycle (draft -> in_review -> approved /
-- rejected, approved -> undone with the revert patch), idempotency key per
-- domain, audit row per transition, in-app notice to the proposer on a
-- decision. A draft is never official and never sends/commits/activates by
-- itself; approval only marks the draft approved for the owning door.
-- Relations are by reference: initiation card, project, PLC stage/gate,
-- target place/ref, owner. Settings stay in each domain's stored settings
-- document; this migration adds no settings key of its own.
-- RESET: project data (deleted with the sites part, like plc22 initiation).

CREATE TABLE IF NOT EXISTS public.initiation_ai_drafts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  domain text NOT NULL CHECK (domain IN ('risk','resource','quality','communications')),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN
    ('draft','in_review','approved','rejected','undone')),
  target_place text NOT NULL,
  target_ref text NOT NULL,
  initiation_card_ref text NOT NULL,
  project_ref text NOT NULL,
  plc_stage_ref text,
  plc_gate_ref text,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  diff jsonb NOT NULL DEFAULT '[]'::jsonb,
  revert_patch jsonb,
  base_version integer NOT NULL DEFAULT 0,
  row_version integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  idempotency_key text NOT NULL,
  proposed_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  reviewed_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  approved_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  owner_ref text,
  decision_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  UNIQUE (domain, idempotency_key)
);
CREATE INDEX IF NOT EXISTS initiation_ai_drafts_card_idx
  ON public.initiation_ai_drafts (domain, initiation_card_ref, status, updated_at DESC);
CREATE INDEX IF NOT EXISTS initiation_ai_drafts_queue_idx
  ON public.initiation_ai_drafts (domain, status, updated_at DESC);

DO $$ DECLARE t text; app_roles text; BEGIN
  FOREACH t IN ARRAY ARRAY['initiation_ai_drafts'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_definer_read', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer, pmis_reset_owner USING (true)', t || '_definer_read', t);
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    ELSE
      EXECUTE format('CREATE POLICY %I ON public.%I FOR SELECT TO pmis_definer USING (true)', t || '_definer_read', t);
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding())', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    -- Revoke from both app roles in one statement: app_grants.sql grants sham_app
    -- directly, so naming only pmis_app would leave sham_app's grant in place.
    SELECT string_agg(rolname, ', ') INTO app_roles
      FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
    IF app_roles IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM %s', t, app_roles);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- data reset classification (0152), tolerant idempotent patch
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''initiation_ai_drafts''' IN def) = 0 AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''', '''alert_rule_fires'', ''initiation_ai_drafts''');
  END IF;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION public.initiation_draft_module(p_domain text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$ SELECT CASE p_domain
  WHEN 'risk' THEN 'risks' WHEN 'resource' THEN 'sites'
  WHEN 'quality' THEN 'quality' ELSE 'dashboard' END $$;

-- Current-permission re-check at the door: membership alone grants nothing.
-- view = module view, edit = module edit (create / submit for review),
-- approve = module approve (approve / reject / undo). Admin settings edit
-- is the documented break-glass, as in the plc22 initiation doors.
CREATE OR REPLACE FUNCTION public.initiation_draft_require(p_domain text, p_action text)
RETURNS uuid LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); module_ text := public.initiation_draft_module(p_domain);
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'initiation draft: signed-in actor required'
    USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_domain NOT IN ('risk','resource','quality','communications') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Unknown initiation domain.'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = actor
                 AND u.status::text = 'active' AND u.deleted_at IS NULL) THEN
    RAISE EXCEPTION 'initiation draft: active user required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN RETURN actor; END IF;
  IF p_action = 'view' AND NOT (public.app_has_permission(actor, module_, 'view'::"PermissionAction")
      OR public.app_has_permission(actor, module_, 'view_audit'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation draft: view on % required', module_ USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_action = 'edit' AND NOT public.app_has_permission(actor, module_, 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'initiation draft: edit on % required', module_ USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_action = 'approve' AND NOT (public.app_has_permission(actor, module_, 'approve'::"PermissionAction")
      OR public.app_has_permission(actor, 'approvals', 'approve'::"PermissionAction")) THEN
    RAISE EXCEPTION 'initiation draft: approve on % required', module_ USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.initiation_draft_json(d public.initiation_ai_drafts)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$ SELECT to_jsonb(d) || jsonb_build_object(
  'official', false, 'draft_only', true,
  'can_send', false, 'can_commit', false, 'can_activate', false) $$;

CREATE OR REPLACE FUNCTION public.initiation_draft_visible(d public.initiation_ai_drafts, p_actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT d.proposed_by = p_actor OR d.reviewed_by = p_actor OR d.approved_by = p_actor
    OR public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
    OR public.app_has_permission(p_actor, public.initiation_draft_module(d.domain), 'view_audit'::"PermissionAction")
    OR public.app_has_permission(p_actor, public.initiation_draft_module(d.domain), 'approve'::"PermissionAction")
    OR public.app_has_permission(p_actor, 'approvals', 'approve'::"PermissionAction")
$$;

-- Persist one governed draft. Same domain + idempotency key answers the
-- existing row (idempotent replay), never a duplicate.
CREATE OR REPLACE FUNCTION public.initiation_draft_save(p_domain text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.initiation_draft_require(p_domain, 'edit');
  d public.initiation_ai_drafts; replay boolean := false;
BEGIN
  IF p_payload IS NULL OR jsonb_typeof(p_payload) <> 'object'
     OR coalesce(btrim(p_payload ->> 'target_place'), '') = ''
     OR coalesce(btrim(p_payload ->> 'target_ref'), '') = ''
     OR coalesce(btrim(p_payload ->> 'initiation_card_ref'), '') = ''
     OR coalesce(btrim(p_payload ->> 'project_ref'), '') = ''
     OR coalesce(btrim(p_payload ->> 'idempotency_key'), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'A draft needs target place/ref, initiation card, project and idempotency key.'));
  END IF;
  INSERT INTO public.initiation_ai_drafts
    (domain, target_place, target_ref, initiation_card_ref, project_ref,
     plc_stage_ref, plc_gate_ref, payload, diff, base_version,
     idempotency_key, proposed_by, owner_ref)
  VALUES (p_domain, p_payload ->> 'target_place', p_payload ->> 'target_ref',
     p_payload ->> 'initiation_card_ref', p_payload ->> 'project_ref',
     nullif(p_payload ->> 'plc_stage_ref', ''), nullif(p_payload ->> 'plc_gate_ref', ''),
     p_payload, coalesce(p_payload -> 'diff', '[]'::jsonb),
     coalesce((p_payload ->> 'base_version')::int, 0),
     p_payload ->> 'idempotency_key', actor, nullif(p_payload ->> 'owner_id', ''))
  ON CONFLICT (domain, idempotency_key) DO NOTHING
  RETURNING * INTO d;
  IF d IS NULL THEN
    replay := true;
    SELECT * INTO d FROM public.initiation_ai_drafts
     WHERE domain = p_domain AND idempotency_key = p_payload ->> 'idempotency_key';
    IF NOT public.initiation_draft_visible(d, actor) THEN
      RAISE EXCEPTION 'initiation draft: outside your scope' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.log_audit_write('initiation_' || p_domain || '_ai_draft_created',
      'initiation_ai_draft', d.id::text, NULL, public.initiation_draft_json(d), NULL);
  END IF;
  RETURN public.initiation_draft_json(d) || jsonb_build_object('idempotent_replay', replay);
END $$;

CREATE OR REPLACE FUNCTION public.initiation_draft_list(
  p_domain text, p_card_ref text DEFAULT NULL, p_status text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.initiation_draft_require(p_domain, 'view');
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.initiation_draft_json(d) ORDER BY d.updated_at DESC)
      FROM public.initiation_ai_drafts d
     WHERE d.domain = p_domain
       AND (p_card_ref IS NULL OR d.initiation_card_ref = p_card_ref)
       AND (p_status IS NULL OR d.status = p_status)
       AND public.initiation_draft_visible(d, actor)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.initiation_draft_get(p_id uuid)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.initiation_ai_drafts; actor uuid;
BEGIN
  SELECT * INTO d FROM public.initiation_ai_drafts WHERE id = p_id;
  IF d IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  actor := public.initiation_draft_require(d.domain, 'view');
  IF NOT public.initiation_draft_visible(d, actor) THEN
    RAISE EXCEPTION 'initiation draft: outside your scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN public.initiation_draft_json(d);
END $$;

-- Review / approve / reject / undo. AI never decides: the actor is a signed
-- -in human whose current permission is re-checked here; the approver must
-- differ from the proposer; a stale base version refuses approval; undo
-- returns the revert patch built from the stored diff. Every move is
-- audited and the proposer is notified in-app on a decision.
CREATE OR REPLACE FUNCTION public.initiation_draft_transition(
  p_id uuid, p_action text, p_current_version int DEFAULT NULL, p_reason text DEFAULT NULL)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE d public.initiation_ai_drafts; actor uuid; before jsonb; revert jsonb;
BEGIN
  SELECT * INTO d FROM public.initiation_ai_drafts WHERE id = p_id FOR UPDATE;
  IF d IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  actor := public.initiation_draft_require(d.domain,
    CASE WHEN p_action = 'submit_review' THEN 'edit' ELSE 'approve' END);
  IF NOT public.initiation_draft_visible(d, actor) AND p_action <> 'submit_review' THEN
    RAISE EXCEPTION 'initiation draft: outside your scope' USING ERRCODE = 'insufficient_privilege';
  END IF;
  before := public.initiation_draft_json(d);
  IF p_action = 'submit_review' THEN
    IF d.status <> 'draft' THEN PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'Only a draft can be submitted for review.')); END IF;
    UPDATE public.initiation_ai_drafts SET status = 'in_review',
      row_version = row_version + 1, updated_at = now() WHERE id = d.id RETURNING * INTO d;
  ELSIF p_action = 'approve' THEN
    IF d.status <> 'in_review' THEN PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'Only a draft in review can be approved.')); END IF;
    IF actor = d.proposed_by THEN RAISE EXCEPTION
      'initiation draft: approver must differ from the proposer' USING ERRCODE = 'insufficient_privilege'; END IF;
    IF p_current_version IS NOT NULL AND p_current_version <> d.base_version THEN
      PERFORM public.wf_err('precondition_failed', jsonb_build_object(
        'detail', 'The record changed since the draft; re-draft on the current version.')); END IF;
    IF coalesce(btrim(d.owner_ref), '') = '' THEN PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'A draft owner is required before approval.')); END IF;
    UPDATE public.initiation_ai_drafts SET status = 'approved', reviewed_by = actor,
      approved_by = actor, decision_reason = nullif(btrim(coalesce(p_reason, '')), ''),
      decided_at = now(), row_version = row_version + 1, updated_at = now()
     WHERE id = d.id RETURNING * INTO d;
  ELSIF p_action = 'reject' THEN
    IF d.status NOT IN ('draft','in_review') THEN PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'Only a draft or in-review draft can be rejected.')); END IF;
    UPDATE public.initiation_ai_drafts SET status = 'rejected', reviewed_by = actor,
      decision_reason = nullif(btrim(coalesce(p_reason, '')), ''), decided_at = now(),
      row_version = row_version + 1, updated_at = now() WHERE id = d.id RETURNING * INTO d;
  ELSIF p_action = 'undo' THEN
    IF d.status <> 'approved' THEN PERFORM public.wf_err('invalid_transition',
      jsonb_build_object('detail', 'Only an approved draft can be undone.')); END IF;
    SELECT coalesce(jsonb_object_agg(e ->> 'field', e -> 'before'), '{}'::jsonb) INTO revert
      FROM jsonb_array_elements(d.diff) e WHERE e ? 'field';
    UPDATE public.initiation_ai_drafts SET status = 'undone', revert_patch = revert,
      decision_reason = nullif(btrim(coalesce(p_reason, '')), ''), decided_at = now(),
      row_version = row_version + 1, updated_at = now() WHERE id = d.id RETURNING * INTO d;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'Action is submit_review, approve, reject or undo.'));
  END IF;
  PERFORM public.log_audit_write(
    'initiation_' || d.domain || '_ai_draft_' || p_action,
    'initiation_ai_draft', d.id::text, before, public.initiation_draft_json(d),
    nullif(btrim(coalesce(p_reason, '')), ''));
  IF p_action IN ('approve','reject','undo') AND d.proposed_by <> actor THEN
    INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
    VALUES (d.proposed_by, 'in_app', 'system',
      'Initiation AI draft ' || d.status,
      'The ' || d.domain || ' initiation draft for ' || d.initiation_card_ref
        || ' is now ' || d.status || '.',
      coalesce(nullif(d.payload ->> 'surface_link', ''), '/'),
      public.initiation_draft_module(d.domain));
  END IF;
  RETURN public.initiation_draft_json(d) || jsonb_build_object(
    'triggers', jsonb_build_array(jsonb_build_object(
      'kind', 'initiation_' || d.domain || '_ai_draft_' || p_action,
      'dedupe_key', 'initiation-draft:' || d.id::text || ':' || p_action || ':' || d.row_version::text,
      'audit_event', 'initiation.' || d.domain || '.ai_draft_' || p_action,
      'notify', p_action IN ('approve','reject','undo'))));
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.initiation_draft_module(text)',
    'public.initiation_draft_require(text,text)',
    'public.initiation_draft_json(public.initiation_ai_drafts)',
    'public.initiation_draft_visible(public.initiation_ai_drafts,uuid)',
    'public.initiation_draft_save(text,jsonb)',
    'public.initiation_draft_list(text,text,text)',
    'public.initiation_draft_get(uuid)',
    'public.initiation_draft_transition(uuid,text,integer,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Stored initiation Resource settings inside the existing pmo.allocation
-- document (no new settings key): full initiation object beside the flat
-- initiation_ai_draft_enabled switch the settings screen already edits.
CREATE OR REPLACE FUNCTION public.pmo_allocation_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"default_mode": "hours", "default_weekly_hours": 40, "over_allocation_pct": 100, "request_ttl_days": 7, "simulation_weeks": 8, "notify_decisions": false, "reallocation_enabled": false, "reallocation_go_live_weight": 60, "reallocation_capacity_weight": 40, "reallocation_min_score": 50, "reallocation_horizon_weeks": 8, "qualification_guard_enabled": false, "qualification_warn_only": false, "critical_skill_codes": [], "qualification_warn_days": 30, "qualification_min_levels": {}, "qualification_proof_required_skills": [], "qualification_mode": "off", "critical_skill_requirements": [], "qualification_certificate_codes": {}, "qualification_waiver_enabled": true, "qualification_waiver_max_days": 366, "qualification_notify_enabled": false, "initiation_ai_draft_enabled": false, "initiation": {"enabled": true, "plan_required": true, "require_critical_role_holder": true, "require_competence_evidence": true, "competence_review_cadence_days": 90, "ai_draft_enabled": false, "notify_on_blocked": true}}'::jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'pmo.allocation';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || (v - 'pmo_type') || jsonb_build_object('initiation',
    (d -> 'initiation') || coalesce(v -> 'initiation', '{}'::jsonb)); -- strip legacy pmo_type; #3865 owns it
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

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['public.pmo_allocation_cfg()',
    'public.admin_set_pmo_allocation(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.admin_set_pmo_allocation(jsonb, text, integer) TO pmis_app;
    REVOKE ALL ON FUNCTION public.pmo_allocation_cfg() FROM pmis_app;
  END IF;
END $$;
