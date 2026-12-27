-- 12221_initiation_risk_persisted: persisted initiation Risk/Issue/RAID AI drafts + stored settings completion
-- (Ahmed, 2026-12-14). Mirror: db/sql/12221_initiation_risk_persisted.sql (byte-identical).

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

DO $$ DECLARE t text; BEGIN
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
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app')
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app')) THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM ', t)
        || (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('pmis_app', 'sham_app'));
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
  -- Separation of duties inside the door itself: only the draft's owner
  -- (its proposer) submits it for review, and neither reject nor undo may
  -- be done by that same owner/submitter (approve already refuses the
  -- proposer below). Visibility applies to every action, submit included:
  -- nobody submits another person's draft.
  IF p_action = 'submit_review' AND actor <> d.proposed_by THEN
    RAISE EXCEPTION 'initiation draft: only the draft owner may submit it for review'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_action IN ('reject', 'undo') AND actor = d.proposed_by THEN
    RAISE EXCEPTION 'initiation draft: reject/undo must differ from the draft owner/submitter'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.initiation_draft_visible(d, actor) THEN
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
  -- Internal helpers are definer-only (require/visible in app hands would
  -- answer permission/visibility probes); the four doors go to the app.
  FOREACH f IN ARRAY ARRAY[
    'public.initiation_draft_module(text)',
    'public.initiation_draft_require(text,text)',
    'public.initiation_draft_json(public.initiation_ai_drafts)',
    'public.initiation_draft_visible(public.initiation_ai_drafts,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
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

-- Stored initiation Risk settings inside the existing pmo.risk.plc document
-- (no new settings key): the nine door switches keep their meaning, and an
-- `initiation` object carries the full initiation settings. The door still
-- refuses unknown keys; initiation sub-keys are type-checked in the service
-- (validateInitiationRiskSettings) and here by shape.
CREATE OR REPLACE FUNCTION public.pmo_risk_plc_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; d jsonb := '{"gate_assessment_enabled": true, "realise_preview_enabled": true, "close_preview_enabled": true, "ai_proposal_enabled": false, "external_read_enabled": false, "export_enabled": false, "sensitive_export_enabled": false, "mobile_draft_enabled": true, "notification_emit_enabled": false, "initiation": {"enabled": true, "plan_required": true, "min_top_risks": 3, "require_within_appetite": true, "require_response_for_high": true, "review_cadence_days": 14, "ai_draft_enabled": false, "notify_on_blocked": true}}'::jsonb;
BEGIN
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'pmo.risk.plc';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN RETURN d; END IF;
  RETURN d || v || jsonb_build_object('initiation',
    (d -> 'initiation') || coalesce(v -> 'initiation', '{}'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_pmo_risk_plc_settings(p_body jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; nxt jsonb; d jsonb := public.pmo_risk_plc_settings();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_body IS NULL OR jsonb_typeof(p_body) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body) x WHERE x NOT IN (SELECT jsonb_object_keys(d)))
     OR EXISTS (SELECT 1 FROM jsonb_each(p_body) e
                 WHERE e.key <> 'initiation' AND jsonb_typeof(e.value) <> 'boolean')
     OR (p_body ? 'initiation' AND (jsonb_typeof(p_body -> 'initiation') <> 'object'
         OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_body -> 'initiation') x
                     WHERE x NOT IN (SELECT jsonb_object_keys(d -> 'initiation')))
         OR EXISTS (SELECT 1 FROM jsonb_each(p_body -> 'initiation') e
                     WHERE jsonb_typeof(e.value) <> jsonb_typeof((d -> 'initiation') -> e.key))))
     OR (CASE WHEN jsonb_typeof(p_body -> 'initiation' -> 'min_top_risks') = 'number'
             THEN (p_body -> 'initiation' ->> 'min_top_risks')::numeric <> trunc((p_body -> 'initiation' ->> 'min_top_risks')::numeric)
               OR (p_body -> 'initiation' ->> 'min_top_risks')::numeric NOT BETWEEN 1 AND 25
             ELSE p_body -> 'initiation' ? 'min_top_risks' END)
     OR (CASE WHEN jsonb_typeof(p_body -> 'initiation' -> 'review_cadence_days') = 'number'
             THEN (p_body -> 'initiation' ->> 'review_cadence_days')::numeric <> trunc((p_body -> 'initiation' ->> 'review_cadence_days')::numeric)
               OR (p_body -> 'initiation' ->> 'review_cadence_days')::numeric NOT BETWEEN 1 AND 365
             ELSE p_body -> 'initiation' ? 'review_cadence_days' END) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/settings', 'invalid', 'PLC risk settings carry the nine known boolean switches plus the initiation object; unknown keys refuse.')));
  END IF;
  nxt := d || p_body || jsonb_build_object('initiation',
    (d -> 'initiation') || coalesce(p_body -> 'initiation', '{}'::jsonb));
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('pmo.risk.plc', d, 'PLC risk doors + initiation risk settings. Changed only through admin_set_pmo_risk_plc_settings.', now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'pmo.risk.plc' FOR UPDATE;
  cur := public.pmo_risk_plc_settings();
  IF p_version IS NOT NULL AND p_version <> public.settings_etag('pmo.risk.plc') THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF cur = nxt THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the settings.')); END IF;
  UPDATE public.settings SET value = nxt, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'pmo.risk.plc';
  PERFORM public.log_audit_write('pmo_risk_plc_settings_update', 'setting', 'pmo.risk.plc', cur, nxt, btrim(p_reason));
  RETURN public.pmo_risk_plc_settings_state();
END $$;

-- Guarded: on a fresh install this migration runs before the registry (9639)
-- in lexical order, so 9924 declares the key with the initiation default
-- there; on an existing install the update below runs.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
UPDATE public.settings_registry
   SET default_value = default_value || '{"initiation":{"enabled":true,"plan_required":true,"min_top_risks":3,"require_within_appetite":true,"require_response_for_high":true,"review_cadence_days":14,"ai_draft_enabled":false,"notify_on_blocked":true}}'::jsonb,
       updated_at = now()
 WHERE key = 'pmo.risk.plc' AND NOT (default_value ? 'initiation');
    $reg$;
  END IF;
END $$;

DO $$ DECLARE f text; BEGIN
  -- The raw settings document is definer-only; the gated
  -- pmo_risk_plc_settings_state() (9924) is the app read door.
  FOREACH f IN ARRAY ARRAY['public.pmo_risk_plc_settings()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION %s FROM sham_app', f);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['public.admin_set_pmo_risk_plc_settings(jsonb,text,integer)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
