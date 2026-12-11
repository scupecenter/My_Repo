-- Migration 10200 (record locks UI, items #1507/#1510, must-haves م-5, م-8, م-9, م-16, P4-2, P4-3, P4-5): the record-lock screen and the break-glass
-- unlock request, on top of the record-lock store of L4-1. Additive. Mirror: db/sql/10200_record_locks_ui.sql (kept identical).
--   1. entity_lock_unlock_requests: one pending request per locked record; a System Admin decides it. The request and the decision are
--      audited (entity_lock_unlock_request); an approved decision unlocks through ent_lock_set, the single lock writer.
--   2. record_lock_system_freeze: a definer-only freeze used by governance triggers, so a baseline approval or a recorded gate decision
--      never fails for lack of the recorder's lock right. Idempotent. If the lock store does not yet carry the kind (L4-1 not landed),
--      the freeze is skipped and audited as entity_lock_freeze_skipped instead of failing the governance event.
--   3. record_lock_attach_pmo_hooks: attaches the P4-2/P4-3 triggers (baseline approval freezes the baseline; a recorded gate decision
--      locks the decision) when the PMO tables exist, and reports what it attached. Re-runnable: run it again after the PMO bundles
--      land if they land in a later deploy. The migration calls it once at the end; migrations run in numeric order, so when the PMO
--      bundles (9795, 9680) merge before the next deploy the triggers attach here.
--   4. The record kinds are site, company, task, snag, document; the PMO kinds are project, baseline, gate, benefit, contract, risk.
--      These are the kind strings L4-1 extends entity_locks with; if L4-1 chooses different strings the merge agent reconciles them.
--   5. Data reset: the requests table is classified KEEP (a pending request on a removed target is ignored by the screen).

CREATE TABLE entity_lock_unlock_requests (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  target_kind     text NOT NULL CHECK (target_kind IN ('site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk')),
  target_id       uuid NOT NULL,
  requested_by    uuid NOT NULL,
  requested_at    timestamptz NOT NULL DEFAULT now(),
  reason          text NOT NULL CHECK (char_length(btrim(reason)) >= 3),
  status          text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'denied')),
  decided_by      uuid,
  decided_at      timestamptz,
  decision_reason text,
  CONSTRAINT entity_lock_unlock_requests_decision_pair CHECK ((status = 'pending') = (decided_at IS NULL) AND ((status = 'pending') = (decided_by IS NULL)))
);
CREATE UNIQUE INDEX entity_lock_unlock_requests_pending_idx ON entity_lock_unlock_requests (target_kind, target_id) WHERE status = 'pending';
CREATE INDEX entity_lock_unlock_requests_status_idx ON entity_lock_unlock_requests (status, requested_at DESC);

CREATE TRIGGER a_reg_backstop BEFORE INSERT OR UPDATE OR DELETE ON entity_lock_unlock_requests FOR EACH ROW EXECUTE FUNCTION reg_backstop();

-- Ask for the unlock of a locked record (break-glass, م-9). Any signed-in user may ask; only a System Admin decides (record_lock_unlock_decide).
CREATE OR REPLACE FUNCTION record_lock_unlock_request(p_kind text, p_id uuid, p_reason text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); rid uuid;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_kind NOT IN ('site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL) THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This record is not locked.'));
  END IF;
  IF EXISTS (SELECT 1 FROM public.entity_lock_unlock_requests r WHERE r.target_kind = p_kind AND r.target_id = p_id AND r.status = 'pending') THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'An unlock request for this record is already open.'));
  END IF;
  INSERT INTO public.entity_lock_unlock_requests (target_kind, target_id, requested_by, reason) VALUES (p_kind, p_id, actor, btrim(p_reason)) RETURNING id INTO rid;
  PERFORM public.log_audit_write('entity_lock_unlock_request', p_kind, p_id::text, jsonb_build_object('status', 'none'),
    jsonb_build_object('status', 'pending', 'request_id', rid::text), btrim(p_reason));
  RETURN rid;
END $$;

-- Decide an unlock request. System Admin only: only a System Admin may unlock a lock placed by someone else (D2).
-- An approval unlocks through ent_lock_set, the single lock writer; a denial only closes the request.
CREATE OR REPLACE FUNCTION record_lock_unlock_decide(p_id uuid, p_approve boolean, p_reason text) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); r public.entity_lock_unlock_requests%ROWTYPE;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT public.app_user_is_system_admin(actor) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin decides an unlock request.'));
  END IF;
  IF coalesce(btrim(p_reason), '') = '' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/reason', 'required', 'A reason is required.')));
  END IF;
  SELECT * INTO r FROM public.entity_lock_unlock_requests WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The unlock request does not exist.')); END IF;
  IF r.status <> 'pending' THEN PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This unlock request is already decided.')); END IF;
  IF p_approve THEN
    PERFORM public.ent_lock_set(r.target_kind, r.target_id, false, btrim(p_reason));
  END IF;
  UPDATE public.entity_lock_unlock_requests SET status = CASE WHEN p_approve THEN 'approved' ELSE 'denied' END,
    decided_by = actor, decided_at = now(), decision_reason = btrim(p_reason) WHERE id = p_id;
  PERFORM public.log_audit_write('entity_lock_unlock_request', r.target_kind, r.target_id::text,
    jsonb_build_object('status', 'pending'), jsonb_build_object('status', CASE WHEN p_approve THEN 'approved' ELSE 'denied' END, 'request_id', p_id::text), btrim(p_reason));
END $$;

-- The unlock requests, optionally of one status. A definer function: the application role has no table rights on the requests.
CREATE OR REPLACE FUNCTION record_lock_unlock_requests_json(p_status text) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.requested_at DESC), '[]'::jsonb) FROM (
    SELECT r.id::text AS id, r.target_kind AS kind, r.target_id::text AS target_id, r.reason, r.requested_at::text AS requested_at,
      u.display_name AS requested_by, r.status, d.display_name AS decided_by, r.decided_at::text AS decided_at, r.decision_reason,
      CASE r.target_kind WHEN 'site' THEN (SELECT s.site_code FROM public.sites s WHERE s.id = r.target_id) ELSE NULL END AS label
    FROM public.entity_lock_unlock_requests r
    LEFT JOIN public.users u ON u.id = r.requested_by LEFT JOIN public.users d ON d.id = r.decided_by
    WHERE p_status IS NULL OR r.status = p_status ORDER BY r.requested_at DESC LIMIT 500) x
$$;

-- Freeze one record from a governance event (P4-2, P4-3). Definer-only: the approver or the decision-maker may not hold the lock right,
-- and the governance event must never fail for that. Idempotent: an already-locked record stays locked, with its first reason.
-- If the lock store does not yet carry the kind (L4-1 not landed), the freeze is skipped and audited, never raised.
CREATE OR REPLACE FUNCTION record_lock_system_freeze(p_kind text, p_id uuid, p_reason text, p_actor uuid) RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE was boolean;
BEGIN
  IF p_kind NOT IN ('site', 'company', 'task', 'snag', 'document', 'project', 'baseline', 'gate', 'benefit', 'contract', 'risk') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/kind', 'not_in_list', 'Unknown lock target.')));
  END IF;
  was := EXISTS (SELECT 1 FROM public.entity_locks l WHERE l.target_kind = p_kind AND l.target_id = p_id AND l.unlocked_at IS NULL);
  IF was THEN RETURN 'already-locked'; END IF;
  BEGIN
    INSERT INTO public.entity_locks (target_kind, target_id, reason, locked_by) VALUES (p_kind, p_id, p_reason, coalesce(p_actor, public.app_actor()));
    PERFORM public.log_audit_write('entity_lock', p_kind, p_id::text, jsonb_build_object('locked', false), jsonb_build_object('locked', true), btrim(p_reason));
    RETURN 'frozen';
  EXCEPTION WHEN check_violation OR not_null_violation THEN
    PERFORM public.log_audit_write('entity_lock_freeze_skipped', p_kind, p_id::text, NULL,
      jsonb_build_object('reason', p_reason, 'error', SQLERRM), 'The lock store does not yet carry this kind, or no actor was recorded.');
    RETURN 'skipped';
  END;
END $$;

-- P4-2: an approved baseline freezes. The trigger never fails the approval: a skipped freeze is audited by record_lock_system_freeze.
CREATE OR REPLACE FUNCTION record_lock_baseline_approved_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.record_lock_system_freeze('baseline', NEW.id, 'Baseline approved', NEW.approved_by);
  RETURN NEW;
END $$;

-- P4-3: a recorded gate decision locks the decision at once. The trigger never fails the recording.
CREATE OR REPLACE FUNCTION record_lock_gate_decision_trg() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.record_lock_system_freeze('gate', NEW.id, 'Gate decision recorded', NEW.decided_by);
  RETURN NEW;
END $$;

-- Attach the P4-2/P4-3 triggers when the PMO tables exist. Re-runnable: attach again after the PMO bundles land in a later deploy.
-- Returns what it attached, so the deploy log shows whether the hooks are live.
CREATE OR REPLACE FUNCTION record_lock_attach_pmo_hooks() RETURNS text
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE attached text[] := '{}';
BEGIN
  IF to_regclass('public.baseline_versions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS record_lock_baseline_approved ON public.baseline_versions;
    CREATE TRIGGER record_lock_baseline_approved AFTER UPDATE OF status ON public.baseline_versions
      FOR EACH ROW WHEN (NEW.status = 'approved' AND OLD.status IS DISTINCT FROM 'approved')
      EXECUTE FUNCTION public.record_lock_baseline_approved_trg();
    attached := attached || 'baseline_versions';
  END IF;
  IF to_regclass('public.pmo_stage_gate_decisions') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS record_lock_gate_decision ON public.pmo_stage_gate_decisions;
    CREATE TRIGGER record_lock_gate_decision AFTER INSERT ON public.pmo_stage_gate_decisions
      FOR EACH ROW EXECUTE FUNCTION public.record_lock_gate_decision_trg();
    attached := attached || 'pmo_stage_gate_decisions';
  END IF;
  RETURN CASE WHEN array_length(attached, 1) IS NULL THEN 'no PMO tables yet' ELSE 'attached: ' || array_to_string(attached, ', ') END;
END $$;

SELECT record_lock_attach_pmo_hooks();

DO $$
BEGIN
  ALTER TABLE entity_lock_unlock_requests OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_unlock_request(text, uuid, text) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_unlock_decide(uuid, boolean, text) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_unlock_requests_json(text) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_system_freeze(text, uuid, text, uuid) OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_baseline_approved_trg() OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_gate_decision_trg() OWNER TO pmis_definer;
  ALTER FUNCTION record_lock_attach_pmo_hooks() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION record_lock_unlock_request(text, uuid, text), record_lock_unlock_decide(uuid, boolean, text),
    record_lock_unlock_requests_json(text), record_lock_system_freeze(text, uuid, text, uuid),
    record_lock_baseline_approved_trg(), record_lock_gate_decision_trg(), record_lock_attach_pmo_hooks() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION record_lock_unlock_request(text, uuid, text), record_lock_unlock_decide(uuid, boolean, text),
    record_lock_unlock_requests_json(text), record_lock_system_freeze(text, uuid, text, uuid),
    record_lock_baseline_approved_trg(), record_lock_gate_decision_trg(), record_lock_attach_pmo_hooks() TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT SELECT ON entity_lock_unlock_requests TO pmis_app;
    GRANT EXECUTE ON FUNCTION record_lock_unlock_request(text, uuid, text), record_lock_unlock_decide(uuid, boolean, text),
      record_lock_unlock_requests_json(text), record_lock_system_freeze(text, uuid, text, uuid),
      record_lock_baseline_approved_trg(), record_lock_gate_decision_trg(), record_lock_attach_pmo_hooks() TO pmis_app;
  END IF;
END $$;

-- Data reset coverage (0152): KEEP, like entity_locks. Patched in place (0345 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''entity_lock_unlock_requests''' IN def) = 0 THEN
    IF position('''user_sessions''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    def := replace(def, '''user_sessions''', '''user_sessions'', ''entity_lock_unlock_requests''');
  END IF;
  EXECUTE def;
END $$;
GRANT SELECT, UPDATE ON public.entity_lock_unlock_requests TO pmis_reset_owner;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('record_locks_ui_applied', 'workflow', NULL,
        jsonb_build_object('table', 'entity_lock_unlock_requests', 'functions', jsonb_build_array('record_lock_unlock_request', 'record_lock_unlock_decide', 'record_lock_unlock_requests_json', 'record_lock_system_freeze', 'record_lock_attach_pmo_hooks'), 'hooks', (SELECT record_lock_attach_pmo_hooks())),
        'Record locks UI: the unlock-request table and the PMO freeze hooks (migration 10200).');
