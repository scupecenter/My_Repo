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
--      Admins; the change to live execution state is MANUAL with explicit confirmation (decision q-2:
--      kill is near-destructive), completed by pmo_gate_execution_complete() after the change is made.
--      Nothing in this bundle executes a kill or a hold on a project or a site.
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
INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('pmo.type', '"controlling"'::jsonb, 'PMO type (PMO-13): supportive, controlling, directive or strategic. Governance behavior only; every feature and setting stays available in every type.', now())
ON CONFLICT (key) DO NOTHING;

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
CREATE TABLE IF NOT EXISTS public.pmo_stage_gate_definitions (
  gate_key text PRIMARY KEY,
  sequence integer NOT NULL CHECK (sequence >= 1 AND sequence <= 100),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) >= 1 AND char_length(name_en) <= 160),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) >= 1 AND char_length(name_ar) <= 160),
  portfolio_gate boolean NOT NULL DEFAULT false,
  entry_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  exit_evidence jsonb NOT NULL DEFAULT '[]'::jsonb,
  quorum_policy_id uuid REFERENCES public.approval_quorum_policies (id) ON DELETE RESTRICT,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pmo_stage_gate_definitions
  (gate_key, sequence, name_en, name_ar, portfolio_gate, entry_evidence, exit_evidence) VALUES
  ('idea', 1, 'Idea', 'فكرة', true,
   '[{"key": "problem_statement", "label_en": "Problem statement", "label_ar": "بيان المشكلة"}, {"key": "sponsor_named", "label_en": "Sponsor named", "label_ar": "تسمية الراعي"}]'::jsonb,
   '[{"key": "idea_screened", "label_en": "Idea screened", "label_ar": "فحص الفكرة"}, {"key": "sponsor_confirmed", "label_en": "Sponsor confirmed", "label_ar": "تأكيد الراعي"}]'::jsonb),
  ('business_case', 2, 'Business case', 'دراسة الجدوى', true,
   '[{"key": "business_case_draft", "label_en": "Business case draft", "label_ar": "مسودة دراسة الجدوى"}, {"key": "benefits_outline", "label_en": "Benefits outline", "label_ar": "مخطط الفوائد"}, {"key": "cost_estimate", "label_en": "Cost estimate", "label_ar": "تقدير التكلفة"}]'::jsonb,
   '[{"key": "business_case_approved", "label_en": "Business case approved", "label_ar": "اعتماد دراسة الجدوى"}, {"key": "benefits_baselined", "label_en": "Benefits baselined", "label_ar": "تثبيت خط أساس الفوائد"}]'::jsonb),
  ('plan', 3, 'Plan', 'الخطة', false,
   '[{"key": "plan_draft", "label_en": "Plan draft", "label_ar": "مسودة دراسة الجدوى"}, {"key": "schedule_baseline", "label_en": "Schedule baseline", "label_ar": "خط أساس الجدول"}, {"key": "budget_baseline", "label_en": "Budget baseline", "label_ar": "خط أساس الميزانية"}]'::jsonb,
   '[{"key": "plan_approved", "label_en": "Plan approved", "label_ar": "اعتماد الخطة"}, {"key": "resources_committed", "label_en": "Resources committed", "label_ar": "تخصيص الموارد"}]'::jsonb),
  ('execution', 4, 'Execution', 'التنفيذ', false,
   '[{"key": "execution_started", "label_en": "Execution started", "label_ar": "بدء التنفيذ"}, {"key": "progress_reports", "label_en": "Progress reports", "label_ar": "تقارير التقدم"}]'::jsonb,
   '[{"key": "deliverables_accepted", "label_en": "Deliverables accepted", "label_ar": "قبول المخرجات"}, {"key": "benefits_tracking_started", "label_en": "Benefits tracking started", "label_ar": "بدء تتبع الفوائد"}]'::jsonb),
  ('closure', 5, 'Closure', 'الإغلاق', true,
   '[{"key": "closure_report", "label_en": "Closure report", "label_ar": "تقرير الإغلاق"}, {"key": "lessons_captured", "label_en": "Lessons captured", "label_ar": "توثيق الدروس"}]'::jsonb,
   '[{"key": "benefits_realised_or_handed_over", "label_en": "Benefits realised or handed over", "label_ar": "تحقق الفوائد أو تسليمها"}, {"key": "project_closed", "label_en": "Project closed", "label_ar": "إغلاق المشروع"}]'::jsonb)
ON CONFLICT (gate_key) DO NOTHING;

-- One documented gate decision. Append-only: the latest decision per gate is the state.
CREATE TABLE IF NOT EXISTS public.pmo_stage_gate_decisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_key text NOT NULL REFERENCES public.pmo_stage_gate_definitions (gate_key) ON DELETE RESTRICT,
  subject_kind text NOT NULL CHECK (subject_kind IN ('project', 'site')),
  subject_id uuid NOT NULL,
  round integer NOT NULL CHECK (round >= 1),
  decision text NOT NULL CHECK (decision IN ('go', 'kill', 'hold', 'recycle')),
  goal_id uuid REFERENCES public.goals (id) ON DELETE RESTRICT,
  decided_by uuid REFERENCES public.users (id) ON DELETE RESTRICT,
  decided_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL CHECK (char_length(btrim(note)) >= 3 AND char_length(note) <= 2000),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  quorum_evaluation jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gate_key, subject_kind, subject_id, round)
);
CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_subject_idx
  ON public.pmo_stage_gate_decisions (subject_kind, subject_id, decided_at);
CREATE INDEX IF NOT EXISTS pmo_stage_gate_decisions_goal_idx
  ON public.pmo_stage_gate_decisions (goal_id) WHERE goal_id IS NOT NULL;

-- The maturity ladder. criteria is an object of {key: description} per level.
CREATE TABLE IF NOT EXISTS public.pmo_maturity_levels (
  level integer PRIMARY KEY CHECK (level >= 1 AND level <= 5),
  name_en text NOT NULL CHECK (char_length(btrim(name_en)) >= 1 AND char_length(name_en) <= 160),
  name_ar text NOT NULL CHECK (char_length(btrim(name_ar)) >= 1 AND char_length(name_ar) <= 160),
  criteria jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.pmo_maturity_levels (level, name_en, name_ar, criteria) VALUES
  (1, 'Initial', 'ابتدائي',
   '{"process": "Work happens case by case, with no shared process.", "governance": "Decisions are undocumented.", "reporting": "Status is reported when asked."}'::jsonb),
  (2, 'Repeatable', 'متكرر',
   '{"process": "The main steps are repeated the same way each time.", "governance": "Gate decisions are recorded.", "reporting": "Status is reported on a schedule."}'::jsonb),
  (3, 'Defined', 'محدد',
   '{"process": "One documented process covers every project.", "governance": "Every gate has entry and exit evidence.", "reporting": "One dashboard shows every project."}'::jsonb),
  (4, 'Managed', 'مدار',
   '{"process": "Performance is measured against the plan.", "governance": "Decisions follow the live PMO type.", "reporting": "Deviations trigger a review."}'::jsonb),
  (5, 'Optimizing', 'محسّن',
   '{"process": "Lessons change the process itself.", "governance": "The ladder target is reviewed every cycle.", "reporting": "Benefits realised are tracked to closure."}'::jsonb)
ON CONFLICT (level) DO NOTHING;

-- One maturity assessment of a project or a site.
CREATE TABLE IF NOT EXISTS public.pmo_maturity_assessments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind IN ('project', 'site')),
  subject_id uuid NOT NULL,
  level integer NOT NULL REFERENCES public.pmo_maturity_levels (level) ON DELETE RESTRICT,
  assessed_by uuid REFERENCES public.users (id) ON DELETE RESTRICT,
  assessed_at timestamptz NOT NULL DEFAULT now(),
  note text NOT NULL CHECK (char_length(btrim(note)) >= 3 AND char_length(note) <= 2000),
  evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS pmo_maturity_assessments_subject_idx
  ON public.pmo_maturity_assessments (subject_kind, subject_id, assessed_at);

CREATE OR REPLACE FUNCTION pmo_stage_gates_touch() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := clock_timestamp(); RETURN NEW; END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_stage_gate_definitions', 'pmo_maturity_levels'] LOOP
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
DROP TRIGGER IF EXISTS pmo_stage_gate_decisions_immutable ON pmo_stage_gate_decisions;
CREATE TRIGGER pmo_stage_gate_decisions_immutable BEFORE UPDATE OR DELETE ON pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION pmo_stage_gate_decisions_immutable();

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pmo_stage_gate_definitions', 'pmo_stage_gate_decisions',
    'pmo_maturity_levels', 'pmo_maturity_assessments'] LOOP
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
  decision_id uuid NOT NULL REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE CASCADE,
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
-- pmo_gate_execution_complete() after the change is made by hand with explicit confirmation.
CREATE TABLE IF NOT EXISTS public.pmo_gate_execution_queue (
  decision_id uuid PRIMARY KEY REFERENCES public.pmo_stage_gate_decisions (id) ON DELETE CASCADE,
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
      EXECUTE format('REVOKE ALL ON public.%I FROM pmis_app', t);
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
DECLARE r public.pmo_stage_gate_decisions%ROWTYPE; ids uuid[] := '{}'; v uuid; voters uuid[];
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
    SELECT coalesce(array_agg(x.uid), '{}'::uuid[]) INTO ids FROM public.notify_admin_ids() AS x(uid);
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
DECLARE r public.pmo_stage_gate_decisions%ROWTYPE;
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
  IF to_regproc('public.pmo_automation_emit(text,jsonb)') IS NOT NULL THEN
    BEGIN
      PERFORM public.pmo_automation_emit('gate_decided', jsonb_build_object(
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
DROP TRIGGER IF EXISTS pmo_gate_decision_notify_trg ON public.pmo_stage_gate_decisions;
CREATE TRIGGER pmo_gate_decision_notify_trg AFTER INSERT ON public.pmo_stage_gate_decisions
  FOR EACH ROW EXECUTE FUNCTION public.pmo_gate_decision_notify_trg();

-- Completes the manual execution of a recorded kill or hold: System Admin only, a reason, audited.
-- This records that the change was made by hand; it never makes the change itself.
CREATE OR REPLACE FUNCTION public.pmo_gate_execution_complete(p_decision_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); why text := nullif(btrim(coalesce(p_reason, '')), '');
  q public.pmo_gate_execution_queue%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_system_admin() THEN
    RAISE EXCEPTION 'pmo gate execution: System Admin only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF why IS NULL OR char_length(why) < 3 OR char_length(why) > 1000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/reason', 'code', 'invalid', 'message', 'A reason of 3 to 1000 characters.'))));
  END IF;
  UPDATE public.pmo_gate_execution_queue SET state = 'executed', executed_by = a, executed_at = now(), execution_note = why
    WHERE decision_id = p_decision_id AND state = 'pending_manual' RETURNING * INTO q;
  IF NOT FOUND THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'No pending manual execution for this decision.'));
  END IF;
  PERFORM public.log_audit_write('pmo_gate_execution_complete', 'stage_gate_decision', p_decision_id::text,
    jsonb_build_object('state', 'pending_manual'), jsonb_build_object('state', 'executed', 'executed_by', a), why);
  RETURN jsonb_build_object('decision_id', p_decision_id, 'subject_kind', q.subject_kind, 'subject_id', q.subject_id,
    'requested_action', q.requested_action, 'state', 'executed', 'executed_by', q.executed_by, 'executed_at', q.executed_at);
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
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''pmo_stage_gate_definitions''' IN def) = 0 THEN
    IF position('''phase_gate_rules''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''phase_gate_rules''',
      '''phase_gate_rules'', ''pmo_stage_gate_definitions'', ''pmo_stage_gate_decisions'', ''pmo_maturity_levels'', ''pmo_maturity_assessments''');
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
        jsonb_build_object('tables', jsonb_build_array('pmo_stage_gate_definitions', 'pmo_stage_gate_decisions', 'pmo_maturity_levels', 'pmo_maturity_assessments', 'pmo_gate_decision_deliveries', 'pmo_gate_execution_queue'),
          'doors', jsonb_build_array('pmo_gate_decision_notify', 'pmo_gate_decision_recipients', 'pmo_gate_execution_complete')),
        'PMO path: gate decisions reach their owner through notify_emit with dedupe; kill/hold is recorded and escalated, execution stays manual (migration 9671).');
