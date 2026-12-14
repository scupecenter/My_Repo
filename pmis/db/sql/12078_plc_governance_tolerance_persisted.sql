-- 12078_plc_governance_tolerance_persisted (PLC-063..071, carrier #3914).
-- Mirror: db/sql/12078_plc_governance_tolerance_persisted.sql (byte-identical).
-- Persisted completion over the stored-settings wiring: responsibility
-- matrix and decision policy stay in pmo.plc.governance, tolerance caps in
-- pmo.plc.tolerance (both off by default, admin-set, locked rows/caps
-- never loosened). This migration adds the live registers the assess
-- doors only previewed: decisions with frozen matrix/policy snapshot and
-- recorded votes, delegations, alternates, revocations with audited
-- reassignment, tolerance requests (cumulative anti-splitting source),
-- the deviation register against the frozen baseline, and an event/outbox
-- audit. A timeout escalates and never approves (PLC-068); a variance
-- opens a decision and never rewrites the baseline (PLC-071).
-- Scope is server-derived: app_actor() plus admin.settings view; nothing
-- in a request body widens visibility. Doors are SECURITY DEFINER only.

CREATE TABLE IF NOT EXISTS public.plc_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scope_type text NOT NULL CHECK (scope_type IN ('project','stage','gate','wbs_package','record_type')),
  scope_ref text NOT NULL,
  decision_type text NOT NULL,
  title text NOT NULL DEFAULT '',
  amount numeric,
  creator_id text NOT NULL,
  executor_id text NOT NULL,
  verifier_id text,
  exception_requester_id text,
  accountable_id text NOT NULL,
  informed jsonb NOT NULL DEFAULT '[]'::jsonb,
  matrix_snapshot jsonb NOT NULL,
  policy_snapshot jsonb NOT NULL,
  settings_version integer,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open','approved','rejected','blocked','escalated')),
  escalation_step text,
  verdict jsonb,
  idempotency_key text,
  opened_by uuid NOT NULL,
  opened_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS plc_decisions_idem_idx
  ON public.plc_decisions (opened_by, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS plc_decisions_status_idx ON public.plc_decisions (status, opened_at);
CREATE INDEX IF NOT EXISTS plc_decisions_scope_idx ON public.plc_decisions (scope_type, scope_ref, status);

CREATE TABLE IF NOT EXISTS public.plc_decision_votes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL REFERENCES public.plc_decisions(id) ON DELETE CASCADE,
  voter_id text NOT NULL,
  role text NOT NULL,
  vote text NOT NULL CHECK (vote IN ('approve','reject','abstain','veto')),
  conflict_declared boolean NOT NULL DEFAULT false,
  delegated_from text,
  delegation jsonb,
  alternate_for text,
  alternate jsonb,
  recorded_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, voter_id)
);

CREATE TABLE IF NOT EXISTS public.plc_delegations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  delegator_id text NOT NULL,
  delegate_id text NOT NULL,
  scope_ref text NOT NULL,
  decision_types jsonb NOT NULL DEFAULT '[]'::jsonb,
  valid_from timestamptz NOT NULL,
  valid_to timestamptz NOT NULL,
  amount_ceiling numeric,
  subdelegated boolean NOT NULL DEFAULT false,
  reason text NOT NULL,
  created_by uuid NOT NULL,
  revoked_at timestamptz,
  revoked_reason text,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.plc_alternates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  principal_id text NOT NULL,
  alternate_id text NOT NULL,
  scope_ref text NOT NULL,
  activation text NOT NULL CHECK (activation IN ('manual','automatic')),
  absent_since timestamptz,
  active boolean NOT NULL DEFAULT false,
  activated_by uuid,
  activated_at timestamptz,
  reason text NOT NULL,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.plc_revocations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_id text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('authority','delegation','alternate')),
  reason text NOT NULL,
  reassigned_to text,
  revoked_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plc_revocations_subject_idx ON public.plc_revocations (subject_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.plc_tolerance_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_ref text NOT NULL,
  stage_code text NOT NULL,
  wbs_package_id text NOT NULL,
  dimension text NOT NULL CHECK (dimension IN ('time','cost','scope','quality','benefit','risk')),
  amount numeric NOT NULL,
  requester_id text NOT NULL,
  purpose text NOT NULL,
  status text NOT NULL DEFAULT 'recorded',
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS plc_tolerance_requests_window_idx
  ON public.plc_tolerance_requests (project_ref, stage_code, wbs_package_id, dimension, created_at DESC);

CREATE TABLE IF NOT EXISTS public.plc_deviations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_ref text NOT NULL,
  stage_code text NOT NULL DEFAULT '',
  wbs_package_id text NOT NULL DEFAULT '',
  dimension text NOT NULL CHECK (dimension IN ('time','cost','scope','quality','benefit','risk')),
  baseline_version integer NOT NULL,
  baseline_value numeric,
  planned numeric NOT NULL,
  forecast numeric NOT NULL,
  actual numeric NOT NULL,
  forecast_deviation numeric NOT NULL,
  actual_deviation numeric NOT NULL,
  cap numeric NOT NULL,
  unit text NOT NULL,
  binding_source text,
  verdict text NOT NULL,
  splitting jsonb NOT NULL DEFAULT '{}'::jsonb,
  cause text NOT NULL,
  impact text NOT NULL,
  correction text NOT NULL,
  status text NOT NULL DEFAULT 'escalated'
    CHECK (status IN ('within_tolerance','escalated','stopped','decided','closed')),
  decision_id uuid REFERENCES public.plc_decisions(id) ON DELETE SET NULL,
  requester_id text NOT NULL,
  settle_decision jsonb,
  idempotency_key text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  decided_at timestamptz,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS plc_deviations_idem_idx
  ON public.plc_deviations (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX IF NOT EXISTS plc_deviations_status_idx ON public.plc_deviations (status, created_at DESC);

CREATE TABLE IF NOT EXISTS public.plc_governance_events (
  id bigserial PRIMARY KEY,
  kind text NOT NULL,
  ref_id uuid,
  actor_id uuid,
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.plc_governance_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  ref_id uuid,
  recipient_ref text NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','dead')),
  attempts integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

DO $$ DECLARE t text; app_roles text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc_decisions','plc_decision_votes','plc_delegations','plc_alternates',
    'plc_revocations','plc_tolerance_requests','plc_deviations','plc_governance_events','plc_governance_outbox'] LOOP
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
  IF position('''plc_decisions''' IN def) = 0 AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''',
      '''alert_rule_fires'', ''plc_decisions'', ''plc_decision_votes'', ''plc_delegations'', ''plc_alternates'', ''plc_revocations'', ''plc_tolerance_requests'', ''plc_deviations'', ''plc_governance_events'', ''plc_governance_outbox''');
  END IF;
  EXECUTE def;
END $$;

CREATE OR REPLACE FUNCTION public.plc_gov_actor() RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor();
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'plc governance: signed-in actor required (PLC-063..071)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN actor;
END $$;

CREATE OR REPLACE FUNCTION public.plc_gov_is_admin() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(public.app_actor_is_admin('admin.settings', 'view'), false)
      OR coalesce(public.app_actor_is_system_admin(), false)
$$;

CREATE OR REPLACE FUNCTION public.plc_decision_json(d public.plc_decisions) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT to_jsonb(d) - 'opened_by'
$$;

CREATE OR REPLACE FUNCTION public.plc_decision_visible(d public.plc_decisions, actor uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.plc_gov_is_admin()
      OR d.opened_by = actor
      OR d.creator_id = actor::text OR d.executor_id = actor::text
      OR d.accountable_id = actor::text
      OR d.informed @> to_jsonb(actor::text)
      OR EXISTS (SELECT 1 FROM public.plc_decision_votes v
                 WHERE v.decision_id = d.id AND v.voter_id = actor::text)
$$;

CREATE OR REPLACE FUNCTION public.plc_decision_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); d public.plc_decisions; r text;
BEGIN
  IF coalesce(p->>'scope_ref','') = '' OR coalesce(p->>'decision_type','') = ''
     OR coalesce(p->>'creator_id','') = '' OR coalesce(p->>'executor_id','') = ''
     OR coalesce(p->>'accountable_id','') = '' OR p->'matrix_snapshot' IS NULL
     OR p->'policy_snapshot' IS NULL THEN
    RAISE EXCEPTION 'plc decision needs scope, type, creator, executor, one accountable and the frozen matrix/policy snapshot (PLC-063)'
      USING ERRCODE = 'check_violation';
  END IF;
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT * INTO d FROM public.plc_decisions
     WHERE opened_by = actor AND idempotency_key = p->>'idempotency_key';
    IF FOUND THEN RETURN public.plc_decision_json(d) || jsonb_build_object('idempotent_replay', true); END IF;
  END IF;
  INSERT INTO public.plc_decisions (scope_type, scope_ref, decision_type, title, amount,
    creator_id, executor_id, verifier_id, exception_requester_id, accountable_id, informed,
    matrix_snapshot, policy_snapshot, settings_version, idempotency_key, opened_by)
  VALUES (p->>'scope_type', p->>'scope_ref', p->>'decision_type', coalesce(p->>'title',''),
    nullif(p->>'amount','')::numeric, p->>'creator_id', p->>'executor_id',
    nullif(p->>'verifier_id',''), nullif(p->>'exception_requester_id',''), p->>'accountable_id',
    coalesce(p->'informed','[]'::jsonb), p->'matrix_snapshot', p->'policy_snapshot',
    nullif(p->>'settings_version','')::integer, nullif(p->>'idempotency_key',''), actor)
  RETURNING * INTO d;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('decision_opened', d.id, actor,
    jsonb_build_object('scope_type', d.scope_type, 'scope_ref', d.scope_ref,
      'decision_type', d.decision_type, 'accountable', d.accountable_id));
  FOR r IN SELECT jsonb_array_elements_text(d.informed) LOOP
    INSERT INTO public.plc_governance_outbox (kind, ref_id, recipient_ref, title)
    VALUES ('decision_opened', d.id, r, 'PLC decision opened: ' || d.decision_type);
  END LOOP;
  RETURN public.plc_decision_json(d);
END $$;

CREATE OR REPLACE FUNCTION public.plc_decision_list(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.plc_decision_json(d) ORDER BY d.opened_at DESC)
    FROM (SELECT * FROM public.plc_decisions
          WHERE (p_status IS NULL OR status = p_status)
          ORDER BY opened_at DESC LIMIT 200) d
    WHERE public.plc_decision_visible(d, actor)), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_decision_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); d public.plc_decisions;
BEGIN
  SELECT * INTO d FROM public.plc_decisions WHERE id = p_id;
  IF NOT FOUND OR NOT public.plc_decision_visible(d, actor) THEN
    RAISE EXCEPTION 'plc decision not found or not visible' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN jsonb_build_object(
    'decision', public.plc_decision_json(d),
    'votes', coalesce((SELECT jsonb_agg(to_jsonb(v) - 'recorded_by' ORDER BY v.created_at)
      FROM public.plc_decision_votes v WHERE v.decision_id = d.id), '[]'::jsonb),
    'revoked_ids', coalesce((SELECT jsonb_agg(DISTINCT subject_id)
      FROM public.plc_revocations WHERE kind = 'authority'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_decision_vote(p_id uuid, p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); d public.plc_decisions;
BEGIN
  SELECT * INTO d FROM public.plc_decisions WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR NOT public.plc_decision_visible(d, actor) THEN
    RAISE EXCEPTION 'plc decision not found or not visible' USING ERRCODE = 'no_data_found';
  END IF;
  IF d.status NOT IN ('open','escalated') THEN
    RAISE EXCEPTION 'plc decision % is %; a settled decision accepts no vote (PLC-064)', d.id, d.status
      USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.plc_revocations
             WHERE kind = 'authority' AND subject_id = p->>'voter_id') THEN
    RAISE EXCEPTION 'authority revoked for %; the submitted snapshot does not restore it (PLC-067)', p->>'voter_id'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.plc_decision_votes (decision_id, voter_id, role, vote, conflict_declared,
    delegated_from, delegation, alternate_for, alternate, recorded_by)
  VALUES (d.id, p->>'voter_id', p->>'role', p->>'vote',
    coalesce((p->>'conflict_declared')::boolean, false), nullif(p->>'delegated_from',''),
    p->'delegation', nullif(p->>'alternate_for',''), p->'alternate', actor)
  ON CONFLICT (decision_id, voter_id) DO UPDATE
    SET role = EXCLUDED.role, vote = EXCLUDED.vote,
        conflict_declared = EXCLUDED.conflict_declared,
        delegated_from = EXCLUDED.delegated_from, delegation = EXCLUDED.delegation,
        alternate_for = EXCLUDED.alternate_for, alternate = EXCLUDED.alternate,
        recorded_by = EXCLUDED.recorded_by, created_at = now();
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('decision_vote', d.id, actor,
    jsonb_build_object('voter_id', p->>'voter_id', 'vote', p->>'vote'));
  RETURN public.plc_decision_get(d.id);
END $$;

CREATE OR REPLACE FUNCTION public.plc_decision_settle(
  p_id uuid, p_status text, p_verdict jsonb, p_step text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); d public.plc_decisions; r text;
BEGIN
  IF p_status NOT IN ('open','approved','rejected','blocked','escalated') THEN
    RAISE EXCEPTION 'unknown plc decision status %', p_status USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.plc_decisions
     SET status = p_status, verdict = p_verdict,
         escalation_step = coalesce(p_step, escalation_step),
         decided_at = CASE WHEN p_status IN ('approved','rejected','blocked') THEN now() ELSE decided_at END,
         version = version + 1, updated_at = now()
   WHERE id = p_id AND status IN ('open','escalated')
  RETURNING * INTO d;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'plc decision % is settled or missing; it never reopens silently (PLC-064)', p_id
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('decision_' || p_status, d.id, actor,
    jsonb_build_object('escalation_step', d.escalation_step, 'timeout_approves', false));
  IF p_status IN ('approved','rejected','blocked','escalated') THEN
    FOR r IN SELECT jsonb_array_elements_text(d.informed) LOOP
      INSERT INTO public.plc_governance_outbox (kind, ref_id, recipient_ref, title)
      VALUES ('decision_' || p_status, d.id, r, 'PLC decision ' || p_status || ': ' || d.decision_type);
    END LOOP;
  END IF;
  RETURN public.plc_decision_json(d);
END $$;

CREATE OR REPLACE FUNCTION public.plc_delegation_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_delegations;
BEGIN
  IF coalesce(p->>'reason','') = '' OR (p->>'valid_to')::timestamptz <= (p->>'valid_from')::timestamptz THEN
    RAISE EXCEPTION 'delegation needs a reason and a valid window (PLC-065)' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.plc_delegations (delegator_id, delegate_id, scope_ref, decision_types,
    valid_from, valid_to, amount_ceiling, subdelegated, reason, created_by)
  VALUES (p->>'delegator_id', p->>'delegate_id', p->>'scope_ref',
    coalesce(p->'decision_types','[]'::jsonb), (p->>'valid_from')::timestamptz,
    (p->>'valid_to')::timestamptz, nullif(p->>'amount_ceiling','')::numeric,
    coalesce((p->>'subdelegated')::boolean, false), p->>'reason', actor)
  RETURNING * INTO row_;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('delegation_created', row_.id, actor,
    jsonb_build_object('delegator_id', row_.delegator_id, 'delegate_id', row_.delegate_id));
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_delegation_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.plc_delegations ORDER BY created_at DESC LIMIT 200) x
    WHERE public.plc_gov_is_admin() OR x.created_by = actor
       OR x.delegator_id = actor::text OR x.delegate_id = actor::text), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_delegation_revoke(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_delegations;
BEGIN
  UPDATE public.plc_delegations SET revoked_at = now(), revoked_reason = p_reason
   WHERE id = p_id AND revoked_at IS NULL
     AND (public.plc_gov_is_admin() OR created_by = actor OR delegator_id = actor::text)
  RETURNING * INTO row_;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'delegation not found, already revoked or not yours (PLC-065/067)'
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.plc_revocations (subject_id, kind, reason, revoked_by)
  VALUES (row_.delegate_id, 'delegation', p_reason, actor);
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('delegation_revoked', row_.id, actor, jsonb_build_object('delegate_id', row_.delegate_id));
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_alternate_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_alternates;
BEGIN
  INSERT INTO public.plc_alternates (principal_id, alternate_id, scope_ref, activation,
    absent_since, reason, created_by)
  VALUES (p->>'principal_id', p->>'alternate_id', p->>'scope_ref', p->>'activation',
    nullif(p->>'absent_since','')::timestamptz, p->>'reason', actor)
  RETURNING * INTO row_;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('alternate_named', row_.id, actor,
    jsonb_build_object('principal_id', row_.principal_id, 'alternate_id', row_.alternate_id));
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_alternate_activate(p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_alternates;
BEGIN
  UPDATE public.plc_alternates
     SET active = true, activated_by = actor, activated_at = now(), reason = p_reason
   WHERE id = p_id AND NOT active
     AND (public.plc_gov_is_admin() OR created_by = actor
          OR principal_id = actor::text OR alternate_id = actor::text)
  RETURNING * INTO row_;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'alternate not found, already active or not yours (PLC-066)'
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('alternate_activated', row_.id, actor,
    jsonb_build_object('principal_id', row_.principal_id, 'visible_scope', 'decision_only'));
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_alternate_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.plc_alternates ORDER BY created_at DESC LIMIT 200) x
    WHERE public.plc_gov_is_admin() OR x.created_by = actor
       OR x.principal_id = actor::text OR x.alternate_id = actor::text), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_revocation_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_revocations;
BEGIN
  IF NOT public.plc_gov_is_admin() THEN
    RAISE EXCEPTION 'revoking authority is an admin act with an audited reassignment (PLC-067)'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.plc_revocations (subject_id, kind, reason, reassigned_to, revoked_by)
  VALUES (p->>'subject_id', coalesce(p->>'kind','authority'), p->>'reason',
    nullif(p->>'reassigned_to',''), actor)
  RETURNING * INTO row_;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('authority_revoked', row_.id, actor,
    jsonb_build_object('subject_id', row_.subject_id, 'reassigned_to', row_.reassigned_to));
  RETURN to_jsonb(row_) - 'revoked_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_revocation_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'revoked_by' ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.plc_revocations ORDER BY created_at DESC LIMIT 200) x
    WHERE public.plc_gov_is_admin() OR x.subject_id = actor::text), '[]'::jsonb),
    'revoked_ids', coalesce((SELECT jsonb_agg(DISTINCT subject_id)
      FROM public.plc_revocations WHERE kind = 'authority'), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_tolerance_request_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_tolerance_requests;
BEGIN
  INSERT INTO public.plc_tolerance_requests (project_ref, stage_code, wbs_package_id,
    dimension, amount, requester_id, purpose, created_by)
  VALUES (p->>'project_ref', p->>'stage_code', p->>'wbs_package_id', p->>'dimension',
    (p->>'amount')::numeric, p->>'requester_id', p->>'purpose', actor)
  RETURNING * INTO row_;
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_tolerance_requests_window(
  p_project text, p_stage text, p_wbs text, p_dimension text, p_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.created_at)
    FROM public.plc_tolerance_requests x
    WHERE x.project_ref = p_project AND x.stage_code = p_stage
      AND x.wbs_package_id = p_wbs AND x.dimension = p_dimension
      AND x.created_at >= now() - make_interval(days => greatest(p_days, 1))
      AND (public.plc_gov_is_admin() OR x.created_by = actor OR x.requester_id = actor::text)),
    '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_deviation_create(p jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_deviations;
BEGIN
  IF p->>'idempotency_key' IS NOT NULL THEN
    SELECT * INTO row_ FROM public.plc_deviations
     WHERE created_by = actor AND idempotency_key = p->>'idempotency_key';
    IF FOUND THEN RETURN to_jsonb(row_) - 'created_by' || jsonb_build_object('idempotent_replay', true); END IF;
  END IF;
  INSERT INTO public.plc_deviations (project_ref, stage_code, wbs_package_id, dimension,
    baseline_version, baseline_value, planned, forecast, actual, forecast_deviation,
    actual_deviation, cap, unit, binding_source, verdict, splitting, cause, impact,
    correction, status, decision_id, requester_id, idempotency_key, created_by)
  VALUES (p->>'project_ref', coalesce(p->>'stage_code',''), coalesce(p->>'wbs_package_id',''),
    p->>'dimension', (p->>'baseline_version')::integer, nullif(p->>'baseline_value','')::numeric,
    (p->>'planned')::numeric, (p->>'forecast')::numeric, (p->>'actual')::numeric,
    (p->>'forecast_deviation')::numeric, (p->>'actual_deviation')::numeric,
    (p->>'cap')::numeric, p->>'unit', nullif(p->>'binding_source',''), p->>'verdict',
    coalesce(p->'splitting','{}'::jsonb), p->>'cause', p->>'impact', p->>'correction',
    p->>'status', nullif(p->>'decision_id','')::uuid, p->>'requester_id',
    nullif(p->>'idempotency_key',''), actor)
  RETURNING * INTO row_;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('deviation_registered', row_.id, actor,
    jsonb_build_object('dimension', row_.dimension, 'status', row_.status,
      'baseline_version', row_.baseline_version, 'rewrites_baseline', false));
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_deviation_list(p_status text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(to_jsonb(x) - 'created_by' ORDER BY x.created_at DESC)
    FROM (SELECT * FROM public.plc_deviations
          WHERE (p_status IS NULL OR status = p_status)
          ORDER BY created_at DESC LIMIT 200) x
    WHERE public.plc_gov_is_admin() OR x.created_by = actor
       OR x.requester_id = actor::text), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_deviation_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_deviations;
BEGIN
  SELECT * INTO row_ FROM public.plc_deviations WHERE id = p_id;
  IF NOT FOUND OR NOT (public.plc_gov_is_admin() OR row_.created_by = actor
      OR row_.requester_id = actor::text) THEN
    RAISE EXCEPTION 'plc deviation not found or not visible' USING ERRCODE = 'no_data_found';
  END IF;
  RETURN to_jsonb(row_) - 'created_by';
END $$;

CREATE OR REPLACE FUNCTION public.plc_deviation_settle(
  p_id uuid, p_status text, p_decision jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_deviations;
BEGIN
  IF p_status NOT IN ('decided','closed') THEN
    RAISE EXCEPTION 'deviation settles only to decided or closed (PLC-070/071)'
      USING ERRCODE = 'check_violation';
  END IF;
  UPDATE public.plc_deviations
     SET status = p_status, settle_decision = p_decision, decided_at = now(),
         version = version + 1, updated_at = now()
   WHERE id = p_id AND status IN ('escalated','stopped','within_tolerance')
  RETURNING * INTO row_;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'plc deviation % is settled or missing (PLC-071)', p_id
      USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('deviation_' || p_status, row_.id, actor,
    jsonb_build_object('rewrites_baseline', false));
  RETURN to_jsonb(row_) - 'created_by';
END $$;

-- Background tick source: open/escalated decisions awaiting a graded
-- escalation step. The service applies the stored steps; a timeout
-- escalates and never approves (PLC-068).
CREATE OR REPLACE FUNCTION public.plc_gov_tick() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  RETURN jsonb_build_object('due', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', d.id, 'opened_at', d.opened_at,
      'status', d.status, 'escalation_step', d.escalation_step,
      'scope_ref', d.scope_ref, 'decision_type', d.decision_type) ORDER BY d.opened_at)
    FROM public.plc_decisions d
    WHERE d.status IN ('open','escalated')
      AND public.plc_decision_visible(d, actor)), '[]'::jsonb),
    'timeout_approves', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'plc_gov_actor()','plc_gov_is_admin()','plc_decision_json(public.plc_decisions)',
    'plc_decision_visible(public.plc_decisions,uuid)','plc_decision_create(jsonb)',
    'plc_decision_list(text)','plc_decision_get(uuid)','plc_decision_vote(uuid,jsonb)',
    'plc_decision_settle(uuid,text,jsonb,text)','plc_delegation_create(jsonb)',
    'plc_delegation_list()','plc_delegation_revoke(uuid,text)','plc_alternate_create(jsonb)',
    'plc_alternate_activate(uuid,text)','plc_alternate_list()','plc_revocation_create(jsonb)',
    'plc_revocation_list()','plc_tolerance_request_create(jsonb)',
    'plc_tolerance_requests_window(text,text,text,text,integer)','plc_deviation_create(jsonb)',
    'plc_deviation_list(text)','plc_deviation_get(uuid)','plc_deviation_settle(uuid,text,jsonb)',
    'plc_gov_tick()'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Budget and reserve register (initiation finance): one budget model over
-- the existing tolerance caps and the one governance quorum. Cost
-- baseline = base estimate + contingency; total budget adds management
-- reserve. Drawdowns are append-only, idempotent and audited in the
-- governance event register; a reserve is never overdrawn in the door.
CREATE TABLE IF NOT EXISTS public.plc_budgets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_ref text NOT NULL,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  base_estimate numeric NOT NULL CHECK (base_estimate >= 0),
  contingency_reserve numeric NOT NULL CHECK (contingency_reserve >= 0),
  management_reserve numeric NOT NULL CHECK (management_reserve >= 0),
  funding_source text NOT NULL,
  funding_amount numeric NOT NULL CHECK (funding_amount >= 0),
  committed numeric NOT NULL DEFAULT 0 CHECK (committed >= 0),
  actual numeric NOT NULL DEFAULT 0 CHECK (actual >= 0),
  forecast_at_completion numeric CHECK (forecast_at_completion IS NULL OR forecast_at_completion >= 0),
  contingency_drawn numeric NOT NULL DEFAULT 0 CHECK (contingency_drawn >= 0),
  management_drawn numeric NOT NULL DEFAULT 0 CHECK (management_drawn >= 0),
  assessment jsonb NOT NULL DEFAULT '{}'::jsonb,
  idempotency_key text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  version integer NOT NULL DEFAULT 1,
  CHECK (contingency_drawn <= contingency_reserve),
  CHECK (management_drawn <= management_reserve)
);
CREATE UNIQUE INDEX IF NOT EXISTS plc_budgets_idem_idx
  ON public.plc_budgets (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS public.plc_reserve_drawdowns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  budget_id uuid NOT NULL REFERENCES public.plc_budgets(id) ON DELETE CASCADE,
  reserve text NOT NULL CHECK (reserve IN ('contingency','management')),
  amount numeric NOT NULL CHECK (amount > 0),
  requester_id text NOT NULL,
  decision jsonb,
  verdict jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text NOT NULL,
  idempotency_key text,
  created_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS plc_reserve_drawdowns_idem_idx
  ON public.plc_reserve_drawdowns (created_by, idempotency_key) WHERE idempotency_key IS NOT NULL;

DO $$ DECLARE t text; app_roles text; BEGIN
  FOREACH t IN ARRAY ARRAY['plc_budgets','plc_reserve_drawdowns'] LOOP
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
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''plc_budgets''' IN def) = 0 AND position('''plc_decisions''' IN def) > 0 THEN
    def := replace(def, '''plc_decisions''',
      '''plc_budgets'', ''plc_reserve_drawdowns'', ''plc_decisions''');
    EXECUTE def;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.plc_budget_json(b public.plc_budgets) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('budget', to_jsonb(b) - 'created_by',
    'drawdowns', coalesce((SELECT jsonb_agg(to_jsonb(d) - 'created_by' ORDER BY d.created_at)
      FROM public.plc_reserve_drawdowns d WHERE d.budget_id = b.id), '[]'::jsonb))
$$;

CREATE OR REPLACE FUNCTION public.plc_budget_create(p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_budgets;
BEGIN
  IF NOT public.plc_gov_is_admin() THEN
    RAISE EXCEPTION 'plc budget: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'plc budget: reason required' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO row_ FROM public.plc_budgets
   WHERE created_by = actor AND idempotency_key IS NOT NULL
     AND idempotency_key = p_body ->> 'idempotency_key';
  IF FOUND THEN RETURN public.plc_budget_json(row_) || jsonb_build_object('idempotent_replay', true); END IF;
  INSERT INTO public.plc_budgets
    (project_ref, currency, base_estimate, contingency_reserve, management_reserve,
     funding_source, funding_amount, committed, actual, forecast_at_completion,
     contingency_drawn, management_drawn, assessment, idempotency_key, created_by)
  VALUES (p_body ->> 'project_ref', p_body ->> 'currency',
    (p_body ->> 'base_estimate')::numeric, (p_body ->> 'contingency_reserve')::numeric,
    (p_body ->> 'management_reserve')::numeric, p_body ->> 'funding_source',
    (p_body ->> 'funding_amount')::numeric,
    coalesce((p_body ->> 'committed')::numeric, 0), coalesce((p_body ->> 'actual')::numeric, 0),
    nullif(p_body ->> 'forecast_at_completion', '')::numeric,
    coalesce((p_body ->> 'contingency_drawn')::numeric, 0),
    coalesce((p_body ->> 'management_drawn')::numeric, 0),
    coalesce(p_body -> 'assessment', '{}'::jsonb),
    nullif(p_body ->> 'idempotency_key', ''), actor)
  RETURNING * INTO row_;
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('budget_create', row_.id, actor, jsonb_build_object('reason', btrim(p_reason)));
  RETURN public.plc_budget_json(row_) || jsonb_build_object('idempotent_replay', false);
END $$;

CREATE OR REPLACE FUNCTION public.plc_budget_list() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor();
BEGIN
  IF NOT public.plc_gov_is_admin() THEN
    RAISE EXCEPTION 'plc budget: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(public.plc_budget_json(b) ORDER BY b.updated_at DESC)
    FROM (SELECT * FROM public.plc_budgets ORDER BY updated_at DESC LIMIT 200) b), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.plc_budget_get(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_budgets;
BEGIN
  IF NOT public.plc_gov_is_admin() THEN
    RAISE EXCEPTION 'plc budget: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO row_ FROM public.plc_budgets WHERE id = p_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'plc budget: not found' USING ERRCODE = 'no_data_found'; END IF;
  RETURN public.plc_budget_json(row_);
END $$;

CREATE OR REPLACE FUNCTION public.plc_reserve_drawdown(p_id uuid, p_body jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.plc_gov_actor(); row_ public.plc_budgets; amt numeric;
BEGIN
  IF NOT public.plc_gov_is_admin() THEN
    RAISE EXCEPTION 'plc budget: admin.settings view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF char_length(btrim(coalesce(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'plc budget: reason required' USING ERRCODE = 'check_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM public.plc_reserve_drawdowns
             WHERE created_by = actor AND idempotency_key IS NOT NULL
               AND idempotency_key = p_body ->> 'idempotency_key') THEN
    SELECT * INTO row_ FROM public.plc_budgets WHERE id = p_id;
    RETURN public.plc_budget_json(row_) || jsonb_build_object('idempotent_replay', true);
  END IF;
  amt := (p_body ->> 'amount')::numeric;
  SELECT * INTO row_ FROM public.plc_budgets WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'plc budget: not found' USING ERRCODE = 'no_data_found'; END IF;
  IF p_body ->> 'reserve' = 'contingency' THEN
    IF row_.contingency_drawn + amt > row_.contingency_reserve THEN
      RAISE EXCEPTION 'plc budget: contingency reserve insufficient' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.plc_budgets SET contingency_drawn = contingency_drawn + amt,
      version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO row_;
  ELSIF p_body ->> 'reserve' = 'management' THEN
    IF row_.management_drawn + amt > row_.management_reserve THEN
      RAISE EXCEPTION 'plc budget: management reserve insufficient' USING ERRCODE = 'check_violation';
    END IF;
    UPDATE public.plc_budgets SET management_drawn = management_drawn + amt,
      version = version + 1, updated_at = now() WHERE id = p_id RETURNING * INTO row_;
  ELSE
    RAISE EXCEPTION 'plc budget: reserve is contingency or management' USING ERRCODE = 'check_violation';
  END IF;
  INSERT INTO public.plc_reserve_drawdowns
    (budget_id, reserve, amount, requester_id, decision, verdict, reason, idempotency_key, created_by)
  VALUES (p_id, p_body ->> 'reserve', amt, p_body ->> 'requester_id',
    CASE WHEN p_body -> 'decision' = 'null'::jsonb THEN NULL ELSE p_body -> 'decision' END,
    coalesce(p_body -> 'verdict', '{}'::jsonb), btrim(p_reason),
    nullif(p_body ->> 'idempotency_key', ''), actor);
  INSERT INTO public.plc_governance_events (kind, ref_id, actor_id, payload)
  VALUES ('reserve_drawdown', p_id, actor,
    jsonb_build_object('reserve', p_body ->> 'reserve', 'amount', amt, 'reason', btrim(p_reason)));
  RETURN public.plc_budget_json(row_) || jsonb_build_object('idempotent_replay', false);
END $$;

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY['plc_budget_json(public.plc_budgets)','plc_budget_create(jsonb,text)',
    'plc_budget_list()','plc_budget_get(uuid)','plc_reserve_drawdown(uuid,jsonb,text)'] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM sham_app', f);
    END IF;
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;
