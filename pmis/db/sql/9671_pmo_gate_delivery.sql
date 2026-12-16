-- 9671_pmo_gate_delivery: PMO bundle J-2, item 2b (gate decisions via notify_emit; acceptance case B).
-- Mirror: db/sql/9671_pmo_gate_delivery.sql (kept byte-identical to prisma/migrations/9671_pmo_gate_delivery/migration.sql).
--
-- WHAT THIS ADDS. On main there is no gate object: stage gates live only in the unmerged PR #3871
-- (migration 9795, PMO-03), whose pmo_stage_gate_decide only INSERTs the decision and an audit row —
-- the verification refuted Kill/Hold enforcement there (D-05): no UPDATE moves a project or a site.
-- This migration is the delivery layer #3871 rebases onto (merge order: J-1 first, then J-2, then #3871):
--   1. The gate tables, copied verbatim from #3871 (migration 9795): pmo_stage_gate_definitions (five
--      seeded gates: idea, business_case, plan, execution, closure), pmo_stage_gate_decisions
--      (append-only, latest decision per gate is the state), pmo_maturity_levels (ladder 1-5) and
--      pmo_maturity_assessments, with the 'pmo.type' and 'pmo.maturity' settings seeds and the touch /
--      append-only triggers and the RLS block. #3871's later migration is a no-op on these tables
--      (CREATE TABLE IF NOT EXISTS, DROP TRIGGER IF EXISTS, DROP POLICY IF EXISTS). Its decide/can_decide/
--      deciders/state functions are NOT copied here and stay #3871's.
--   2. pmo_gate_decision_deliveries: one row per (decision, recipient, dedupe key). The UNIQUE key IS the
--      dedupe: a second delivery of the same decision to the same person writes nothing new, and the
--      notification itself goes through notify_emit (never a raw INSERT).
--   3. pmo_gate_execution_queue: a kill or hold decision is RECORDED here and escalated to the System
--      Admins; the decision alone changes nothing live. The change to live execution state happens
--      only on the MANUAL explicit confirmation (decision q-2: kill is near-destructive):
--      pmo_gate_execution_complete() (System Admin, reason) applies it in the same transaction --
--      project hold -> status on_hold, kill -> terminated; site hold -> overall_status on_hold,
--      kill -> cancelled -- and refuses, leaving the row pending, when the subject or its table
--      is absent, so an execution is never recorded that did not happen.
--   4. The AFTER INSERT trigger on pmo_stage_gate_decisions delivers every decision automatically, so
--      a decision through #3871's pmo_stage_gate_decide reaches its owner the same way as a decision
--      delivered by hand through pmo_gate_decision_notify(). A failed delivery never stops the decision
--      itself (the approval_engine_trg rule): the failure is recorded as a delivery row.
-- DEPENDENCIES. #3871 (decide/can_decide/deciders/state functions rebase onto these tables; its
-- data_reset_plan patch is broken — its anchor approval_quorum_policies is not in the plan on main —
-- and must be rebased onto the 'phase_gate_rules' anchor used here). #3881 (the notification kinds
-- pmo_gate_decision and pmo_gate_kill_escalation are delivered by notify_emit and are recorded for the
-- catalogue wave; a kind missing from notif_catalogue() is logged and still delivered).
-- RESET. The four gate tables are governance config (KEEP); the deliveries and the execution queue are
-- project data (DELETE, part 'sites').

SELECT set_config('app.region_ids', '*', true);

-- The default PMO type, controlling, until an admin switches it (PMO-13, #3865). A row an admin already
-- saved is left alone. The value is a jsonb string, exactly as pmo_type_get() reads it.

-- The maturity target (this migration owns the key; the editor is admin_set_pmo_maturity below).
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.maturity', '{"target_level": 3}'::jsonb, 'PMO maturity target level, 1 to 5 (PMO-03, migration 9795).', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_pmo_maturity ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_maturity_update ON settings;
DROP TRIGGER IF EXISTS b_settings_pmo_maturity_delete ON settings;
CREATE TRIGGER b_settings_pmo_maturity BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.maturity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_maturity_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.maturity' OR NEW.key = 'pmo.maturity') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_maturity_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.maturity') EXECUTE FUNCTION settings_guarded_keys();

-- One stage gate. entry_evidence and exit_evidence are arrays of
-- {key, label_en, label_ar} — the evidence a decision must name.


-- One documented gate decision. Append-only: the latest decision per gate is the state.
DO $g$ BEGIN IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
  EXECUTE 'CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_subject_idx ON public.pmo_stage_gate_decisions (subject_kind, subject_id, decided_at)';
  EXECUTE 'CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_goal_idx ON public.pmo_stage_gate_decisions (goal_id) WHERE goal_id IS NOT NULL';
END IF; END $g$;

-- The maturity ladder. criteria is an object of {key: description} per level.


-- One maturity assessment of a project or a site.
DO $g$ BEGIN IF to_regclass('public.pmo_maturity_assessments') IS NOT NULL THEN
  EXECUTE 'CREATE INDEX IF NOT EXISTS pmo_maturity_assessments_subject_idx ON public.pmo_maturity_assessments (subject_kind, subject_id, assessed_at)';
END IF; END $g$;

CREATE OR REPLACE FUNCTION pmo_stage_gates_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_maturity_levels'] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON %I', t || '_touch', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION pmo_stage_gates_touch()',
      t || '_touch', t);
  END LOOP;
END $$;

-- Append-only guard, shaped like approval_quorum_votes_immutable (9120): not SECURITY
-- DEFINER, so current_user is the deleter; only the running data reset
-- (pmis_reset_owner inside data_reset_core, marker held) may delete a decision.
-- Every UPDATE, and every other DELETE, is refused.
CREATE OR REPLACE FUNCTION pmo_stage_gate_decisions_immutable() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_user = 'pmis_reset_owner' AND public.data_reset_deleting() THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'stage gate decisions are append-only' USING ERRCODE = 'check_violation';
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN EXECUTE 'DROP TRIGGER IF EXISTS pmo_stage_gate_decisions_immutable ON pmo_stage_gate_decisions'; END IF; END $g$;
DO $g$ BEGIN IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN EXECUTE 'CREATE TRIGGER pmo_stage_gate_decisions_immutable BEFORE UPDATE OR DELETE ON pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION pmo_stage_gate_decisions_immutable()'; END IF; END $g$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_stage_gate_decisions',
    'pmo_maturity_assessments'] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_definer', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL TO pmis_definer USING (true) WITH CHECK (true)', t || '_definer', t);
    EXECUTE format('ALTER TABLE %I OWNER TO pmis_definer', t);
  END LOOP;
END $$;

-- One delivery row per (decision, recipient, dedupe key). The UNIQUE key IS the dedupe: a second
-- delivery of the same decision to the same person writes nothing new. execution_state records that a
-- kill or hold decision is recorded, not executed: the change to live execution state is manual.
CREATE TABLE IF NOT EXISTS public.pmo_gate_decision_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  decision_id uuid NOT NULL,
  recipient_id uuid NOT NULL REFERENCES public.users (id),
  kind text NOT NULL CHECK (kind IN ('pmo_gate_decision', 'pmo_gate_kill_escalation')),
  dedupe_key text NOT NULL,
  execution_state text NOT NULL DEFAULT 'delivered'
    CHECK (execution_state IN ('delivered', 'recorded_not_executed', 'failed')),
  note text,
  delivered_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (decision_id, recipient_id, dedupe_key)
);
CREATE INDEX IF NOT EXISTS pmo_gate_decision_deliveries_decision ON public.pmo_gate_decision_deliveries (decision_id, delivered_at);

-- A kill or hold decision waiting for its manual execution: one row per decision, completed by
-- pmo_gate_execution_complete(), whose explicit confirmation applies the live state change.
CREATE TABLE IF NOT EXISTS public.pmo_gate_execution_queue (
  decision_id uuid PRIMARY KEY,
  subject_kind text NOT NULL CHECK (subject_kind IN ('project', 'site')),
  subject_id uuid NOT NULL,
  requested_action text NOT NULL CHECK (requested_action IN ('kill', 'hold')),
  state text NOT NULL DEFAULT 'pending_manual' CHECK (state IN ('pending_manual', 'executed')),
  requested_by uuid REFERENCES public.users (id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  executed_by uuid REFERENCES public.users (id),
  executed_at timestamptz,
  execution_note text CHECK (execution_note IS NULL OR char_length(execution_note) BETWEEN 3 AND 1000)
);
CREATE INDEX IF NOT EXISTS pmo_gate_execution_queue_state ON public.pmo_gate_execution_queue (state, requested_at);

-- The decision foreign keys bind only where the gate decisions table exists
-- (it is the stage-gates carrier's table; this layer is a consumer).
DO $$
BEGIN
  IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_decision_deliveries_decision_id_fk') THEN
      ALTER TABLE public.pmo_gate_decision_deliveries ADD CONSTRAINT pmo_gate_decision_deliveries_decision_id_fk
        FOREIGN KEY (decision_id) REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE CASCADE;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'pmo_gate_execution_queue_decision_id_fk') THEN
      ALTER TABLE public.pmo_gate_execution_queue ADD CONSTRAINT pmo_gate_execution_queue_decision_id_fk
        FOREIGN KEY (decision_id) REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE CASCADE;
    END IF;
  END IF;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_gate_decision_deliveries', 'pmo_gate_execution_queue'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH t IN ARRAY ARRAY['pmo_gate_decision_deliveries', 'pmo_gate_execution_queue'] LOOP
      EXECUTE format('REVOKE ALL ON public.%I FROM sham_app, pmis_app', t);
    END LOOP;
  END IF;
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_gate_decision_deliveries TO pmis_reset_owner';
  EXECUTE 'GRANT SELECT, DELETE ON public.pmo_gate_execution_queue TO pmis_reset_owner';
END $$;

-- The authorized persons a gate decision must reach: the owner of the linked goal, the voters of an
-- attached quorum policy, and (for kill and hold) the System Admins as an escalation. Never empty:
-- the System Admins are the fallback, and they hold the decision right when no one else is named.
CREATE OR REPLACE FUNCTION public.pmo_gate_decision_recipients(p_decision_id uuid) RETURNS uuid[]
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; ids uuid[] := '{}'; v uuid; voters uuid[];
BEGIN
  SELECT * INTO r FROM public.pmo_stage_gate_decisions WHERE id = p_decision_id;
  IF NOT FOUND THEN RETURN '{}'::uuid[]; END IF;
  IF r.goal_id IS NOT NULL THEN
    SELECT owner_user_id INTO v FROM public.goals WHERE id = r.goal_id;
    IF v IS NOT NULL THEN ids := ids || v; END IF;
  END IF;
  SELECT p.eligible_user_ids INTO voters FROM public.approval_quorum_policies p
    JOIN public.pmo_stage_gate_definitions d ON d.quorum_policy_id = p.id
    WHERE d.gate_key = r.gate_key AND p.is_active;
  IF voters IS NOT NULL THEN ids := ids || voters; END IF;
  IF r.decision IN ('kill', 'hold') THEN
    SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO voters FROM public.notify_admin_ids() AS x(uid);
    ids := ids || voters;
  END IF;
  IF coalesce(array_length(ids, 1), 0) = 0 THEN
    -- the subject owner when the subject has one, else the decider: the
    -- decision reaches its owner, never every System Admin by default
    IF r.subject_kind = 'demand' AND to_regclass('public.pmo_demands') IS NOT NULL THEN
      EXECUTE 'SELECT requested_by FROM public.pmo_demands WHERE id = $1' USING r.subject_id INTO v;
    ELSIF r.subject_kind = 'project' AND to_regclass('public.projects') IS NOT NULL THEN
      EXECUTE 'SELECT created_by FROM public.projects WHERE id = $1' USING r.subject_id INTO v;
    END IF;
    ids := ARRAY[coalesce(v, r.decided_by)];
  END IF;
  SELECT array_agg(DISTINCT x) INTO ids FROM unnest(ids) x WHERE x IS NOT NULL;
  RETURN coalesce(ids, '{}'::uuid[]);
END $$;

-- Delivers one gate decision through notify_emit (acceptance case B). The delivery rows are claimed
-- first, so a second call delivers nothing new; the notification itself carries dedupe 'none' because
-- the deliveries table already is the dedupe. A kill or hold is recorded in the execution queue and
-- escalated to the System Admins; nothing is executed here.
CREATE OR REPLACE FUNCTION public.pmo_gate_decision_notify(p_decision_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record;
  recips uuid[]; new_recips uuid[]; n int := 0; already int := 0;
  title text; body text; exec_state text; admin_ids uuid[]; automation_error text;
BEGIN
  SELECT * INTO r FROM public.pmo_stage_gate_decisions WHERE id = p_decision_id;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The gate decision does not exist.')); END IF;
  recips := public.pmo_gate_decision_recipients(p_decision_id);
  title := left('Gate ' || r.gate_key || ': ' || r.decision || ' (' || r.subject_kind || ')', 200);
  body := left('Gate ' || r.gate_key || ' decided ' || r.decision || ' for ' || r.subject_kind || ' ' || r.subject_id::text
    || ', round ' || r.round::text || '.' || E'\n' || r.note, 2000);
  exec_state := CASE WHEN r.decision IN ('kill', 'hold') THEN 'recorded_not_executed' ELSE 'delivered' END;
  WITH claimed AS (
    INSERT INTO public.pmo_gate_decision_deliveries (decision_id, recipient_id, kind, dedupe_key, execution_state, note)
    SELECT p_decision_id, u, 'pmo_gate_decision', 'gate-decision:' || p_decision_id::text, exec_state,
      CASE WHEN r.decision IN ('kill', 'hold') THEN 'Kill/hold is recorded and escalated; the change to live execution state is manual with explicit confirmation.' ELSE NULL END
    FROM unnest(recips) u WHERE u IS NOT NULL
    ON CONFLICT (decision_id, recipient_id, dedupe_key) DO NOTHING
    RETURNING recipient_id)
  SELECT coalesce(array_agg(recipient_id), '{}'::uuid[]) INTO new_recips FROM claimed;
  already := coalesce(array_length(recips, 1), 0) - coalesce(array_length(new_recips, 1), 0);
  IF coalesce(array_length(new_recips, 1), 0) > 0 THEN
    PERFORM public.notify_emit(new_recips, 'pmo_gate_decision', title, body, NULL, NULL, NULL, 'pmo', 'none', NULL);
    n := coalesce(array_length(new_recips, 1), 0);
  END IF;
  IF r.decision IN ('kill', 'hold') THEN
    INSERT INTO public.pmo_gate_execution_queue (decision_id, subject_kind, subject_id, requested_action, state, requested_by)
      VALUES (p_decision_id, r.subject_kind, r.subject_id, r.decision, 'pending_manual', r.decided_by)
      ON CONFLICT (decision_id) DO NOTHING;
    SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO admin_ids FROM public.notify_admin_ids() AS x(uid);
    WITH claimed AS (
      INSERT INTO public.pmo_gate_decision_deliveries (decision_id, recipient_id, kind, dedupe_key, execution_state, note)
      SELECT p_decision_id, u, 'pmo_gate_kill_escalation', 'gate-kill-escalation:' || p_decision_id::text, 'recorded_not_executed',
        'Kill/hold is recorded and escalated; the change to live execution state is manual with explicit confirmation.'
      FROM unnest(admin_ids) u WHERE u IS NOT NULL
      ON CONFLICT (decision_id, recipient_id, dedupe_key) DO NOTHING
      RETURNING recipient_id)
    SELECT coalesce(array_agg(recipient_id), '{}'::uuid[]) INTO new_recips FROM claimed;
    IF coalesce(array_length(new_recips, 1), 0) > 0 THEN
      PERFORM public.notify_emit(new_recips, 'pmo_gate_kill_escalation',
        left('Gate ' || r.gate_key || ': ' || r.decision || ' recorded — manual execution needed', 200),
        left('A ' || r.decision || ' decision was recorded for ' || r.subject_kind || ' ' || r.subject_id::text
          || ' (gate ' || r.gate_key || ', round ' || r.round::text || '). Nothing was executed: the change to live execution state is manual with explicit confirmation.' || E'\n' || r.note, 2000),
        NULL, NULL, NULL, 'pmo', 'none', NULL);
    END IF;
  END IF;
  IF to_regprocedure('public.pmo_automation_emit(text,jsonb)') IS NOT NULL THEN
    BEGIN
      PERFORM public.pmo_automation_emit('gate_decided', jsonb_build_object(
        'occurrence_key', 'gate-decision:' || p_decision_id::text,
        'decision_id', p_decision_id, 'gate_key', r.gate_key, 'subject_kind', r.subject_kind,
        'subject_id', r.subject_id, 'decision', r.decision, 'round', r.round,
        'recipient_ids', to_jsonb(recips)));
    EXCEPTION WHEN OTHERS THEN
      automation_error := left(SQLERRM, 500);
    END;
  END IF;
  RETURN jsonb_build_object('decision_id', p_decision_id, 'notified', n, 'already_delivered', already,
    'execution', CASE WHEN r.decision IN ('kill', 'hold') THEN 'recorded_not_executed' ELSE 'delivered' END,
    'automation_error', automation_error);
END $$;

-- The trigger that delivers every gate decision the moment it is recorded, by any door. A failed
-- delivery never stops the decision itself (the approval_engine_trg rule): the failure is recorded
-- as a delivery row and the decision stands.
CREATE OR REPLACE FUNCTION public.pmo_gate_decision_notify_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  BEGIN
    PERFORM public.pmo_gate_decision_notify(NEW.id);
  EXCEPTION WHEN OTHERS THEN
    BEGIN
      INSERT INTO public.pmo_gate_decision_deliveries (decision_id, recipient_id, kind, dedupe_key, execution_state, note)
      VALUES (NEW.id, NEW.decided_by, 'pmo_gate_decision', 'gate-decision:' || NEW.id::text || ':failed', 'failed', left(SQLERRM, 500))
      ON CONFLICT (decision_id, recipient_id, dedupe_key) DO NOTHING;
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
  END;
  RETURN NEW;
END $$;
DO $g$ BEGIN IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN EXECUTE 'DROP TRIGGER IF EXISTS pmo_gate_decision_notify_trg ON public.pmo_stage_gate_decisions'; END IF; END $g$;
DO $g$ BEGIN IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN EXECUTE 'CREATE TRIGGER pmo_gate_decision_notify_trg AFTER INSERT ON public.pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.pmo_gate_decision_notify_trg()'; END IF; END $g$;

-- Completes the manual execution of a recorded kill or hold: System Admin only, a reason, audited.
-- The explicit confirmation IS the human gate, and it applies the live execution state in the same
-- transaction: project hold -> status 'on_hold', kill -> 'terminated' (is_active false when the
-- column exists); site hold -> overall_status 'on_hold', kill -> 'cancelled'. The decision alone
-- never does this. When the subject row or its table/column is absent the completion is refused
-- and the queue row stays pending_manual: an execution that did not happen is never recorded.
CREATE OR REPLACE FUNCTION public.pmo_gate_execution_complete(p_decision_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  q public.pmo_gate_execution_queue%ROWTYPE;
  before_status text; after_status text; set_sql text; status_type text;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'pmo gate execution: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF why IS NULL OR char_length(why) < 3 OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  SELECT * INTO q FROM public.pmo_gate_execution_queue
    WHERE decision_id = p_decision_id AND state = 'pending_manual' FOR UPDATE;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No pending manual execution for this decision.'));
  END IF;
  IF q.subject_kind = 'site' THEN
    after_status := CASE WHEN q.requested_action = 'kill' THEN 'cancelled' ELSE 'on_hold' END;
    SELECT udt_name INTO status_type FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'sites' AND column_name = 'overall_status';
    IF to_regclass('public.sites') IS NULL OR status_type IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The site execution state is not available yet; the decision stays pending.'));
    END IF;
    EXECUTE 'SELECT overall_status::text FROM public.sites WHERE id = $1 FOR UPDATE'
      INTO before_status USING q.subject_id;
    IF before_status IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such site; the decision stays pending.'));
    END IF;
    -- overall_status is the "OverallStatus" enum, not text: cast the bound
    -- parameter to the column's own type (udt_name), never assign text to it.
    EXECUTE format('UPDATE public.sites SET overall_status = $1::%I WHERE id = $2', status_type)
      USING after_status, q.subject_id;
  ELSE
    after_status := CASE WHEN q.requested_action = 'kill' THEN 'terminated' ELSE 'on_hold' END;
    IF to_regclass('public.projects') IS NULL OR NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'status') THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The project execution state is not available yet; the decision stays pending.'));
    END IF;
    EXECUTE 'SELECT status::text FROM public.projects WHERE id = $1 FOR UPDATE'
      INTO before_status USING q.subject_id;
    IF before_status IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No such project; the decision stays pending.'));
    END IF;
    set_sql := 'status = $1';
    IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'is_active') THEN
      set_sql := set_sql || CASE WHEN q.requested_action = 'kill' THEN ', is_active = false' ELSE '' END;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'updated_at') THEN
      set_sql := set_sql || ', updated_at = now()';
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = 'projects' AND column_name = 'row_version') THEN
      set_sql := set_sql || ', row_version = row_version + 1';
    END IF;
    EXECUTE 'UPDATE public.projects SET ' || set_sql || ' WHERE id = $2'
      USING after_status, q.subject_id;
  END IF;
  UPDATE public.pmo_gate_execution_queue SET state = 'executed', executed_by = a, executed_at = now(), execution_note = why
    WHERE decision_id = p_decision_id AND state = 'pending_manual' RETURNING * INTO q;
  PERFORM public.log_audit_write('pmo_gate_execution_complete', 'stage_gate_decision', p_decision_id::text,
    jsonb_build_object('state', 'pending_manual', 'live_status', before_status),
    jsonb_build_object('state', 'executed', 'executed_by', a, 'applied', true, 'live_status', after_status), why);
  RETURN jsonb_build_object('decision_id', p_decision_id, 'subject_kind', q.subject_kind, 'subject_id', q.subject_id,
    'requested_action', q.requested_action, 'state', 'executed', 'executed_by', q.executed_by, 'executed_at', q.executed_at,
    'applied', true, 'live_status_before', before_status, 'live_status_after', after_status);
END $$;

-- One gate decision with its deliveries and its execution queue state, for the API read.
CREATE OR REPLACE FUNCTION public.pmo_gate_decision_json(p_decision_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb;
BEGIN
  SELECT jsonb_build_object(
      'id', d.id, 'gate_key', d.gate_key, 'subject_kind', d.subject_kind, 'subject_id', d.subject_id,
      'round', d.round, 'decision', d.decision, 'goal_id', d.goal_id, 'decided_by', d.decided_by,
      'decided_at', d.decided_at, 'note', d.note, 'evidence', d.evidence, 'quorum_evaluation', d.quorum_evaluation,
      'deliveries', public.pmo_gate_decision_deliveries_json(d.id),
      'execution', (SELECT jsonb_build_object('state', q.state, 'requested_action', q.requested_action,
        'requested_at', q.requested_at, 'executed_by', q.executed_by, 'executed_at', q.executed_at,
        'execution_note', q.execution_note)
        FROM public.pmo_gate_execution_queue q WHERE q.decision_id = d.id))
    INTO r FROM public.pmo_stage_gate_decisions d WHERE d.id = p_decision_id;
  IF r IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_gate_decision_deliveries_json(p_decision_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', v.id, 'recipient_id', v.recipient_id, 'recipient_name', u.display_name,
      'kind', v.kind, 'dedupe_key', v.dedupe_key, 'execution_state', v.execution_state,
      'note', v.note, 'delivered_at', v.delivered_at) ORDER BY v.delivered_at), '[]'::jsonb)
  FROM public.pmo_gate_decision_deliveries v
  LEFT JOIN public.users u ON u.id = v.recipient_id
  WHERE v.decision_id = p_decision_id $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_gate_decision_recipients(uuid)', 'pmo_gate_decision_notify(uuid)',
    'pmo_gate_decision_notify_trg()', 'pmo_gate_execution_complete(uuid,text)',
    'pmo_gate_decision_json(uuid)', 'pmo_gate_decision_deliveries_json(uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_gate_decision_recipients(uuid)', 'pmo_gate_decision_notify(uuid)',
      'pmo_gate_execution_complete(uuid,text)', 'pmo_gate_decision_json(uuid)',
      'pmo_gate_decision_deliveries_json(uuid)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

-- Data reset coverage (0361 pattern): the four gate tables are governance config (KEEP); the deliveries
-- and the execution queue are project data (DELETE, part 'sites'). The keep anchor here is
-- 'phase_gate_rules' — #3871's patch used 'approval_quorum_policies', which is not in the plan on main
-- and cannot apply; #3871 must be rebased onto this anchor.
DO $$
DECLARE def text; add text := ''; t text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH t IN ARRAY ARRAY['pmo_stage_gate_definitions', 'pmo_stage_gate_decisions',
                           'pmo_maturity_levels', 'pmo_maturity_assessments'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND position('''' || t || '''' IN def) = 0 THEN
      add := add || ', ''' || t || '''';
    END IF;
  END LOOP;
  IF add <> '' THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''', '''phase_gate_rules''' || add);
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_gate_decision_deliveries''' IN def) = 0 THEN
    IF position('(''baseline_entries'', ''delete''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the delete list anchor was not found'; END IF;
    EXECUTE replace(def, '(''baseline_entries'', ''delete''',
      '(''pmo_gate_decision_deliveries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''pmo_gate_execution_queue'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''baseline_entries'', ''delete''');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_path_gate_delivery_applied', 'workflow', NULL,
        jsonb_build_object('tables', jsonb_build_array('pmo_gate_decision_deliveries', 'pmo_gate_execution_queue'),
          'doors', jsonb_build_array('pmo_gate_decision_notify', 'pmo_gate_decision_recipients', 'pmo_gate_execution_complete')),
        'PMO path: gate decisions reach their owner through notify_emit with dedupe; kill/hold is recorded and escalated, and only the manual explicit confirmation applies the live state (migration 9671).');
