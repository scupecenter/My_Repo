-- 9110_report2_automation_reliability (Report 2 full-automation gap: A3, A7, A8, A10, opportunity 1)
-- Mirror: db/sql/9110_report2_automation_reliability.sql (kept byte-identical).
-- Additive. External delivery stays OFF by default: outbound keeps its existing switch, the gate
-- event is behind automation.gate_event_enabled=false, push keeps its environment (VAPID) gate.
-- A3 push dedupe: an atomic claim (claimed_until/claim_token) so two API processes cannot push
--    the same browser for the same notifications; push_mark clears the claim.
-- A7 gate event: gate_passed / record_cancelled join outbound_event_kinds(); a warehouse gate
--    log row notifies its creator (kind gate_passed) only while the setting above is on, which
--    is what the existing outbound trigger listens to.
-- A8 retry parity: one admin door delivery_retry(kind, id, reason) for outbound, mail and push,
--    matching the existing mail retry (reason required, audited).
-- A10 audit fallback: audit_write_safe() never loses an audit row silently: on failure it stores
--    the row in audit_fallback (KEEP in the data reset plan) and returns -1.
-- Opportunity 1: automation_health_json() read-only counts for the automation-health dashboard
--    (the page itself is carried by #1714; this is the missing data door on main).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at) VALUES
  ('automation.gate_event_enabled', 'false'::jsonb, 'Report2 A7: notify on a warehouse gate pass (gate_passed). Off by default; outbound delivery has its own switch.', now()),
  ('automation.push_claim_seconds', '120'::jsonb, 'Report2 A3: seconds a push sender claims a browser before another process may retry it.', now())
ON CONFLICT (key) DO NOTHING;

-- A3 ---------------------------------------------------------------------
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS claimed_until timestamptz;
ALTER TABLE push_subscriptions ADD COLUMN IF NOT EXISTS claim_token uuid;

CREATE OR REPLACE FUNCTION push_claim_due(p_limit integer, p_claim_seconds integer DEFAULT 120)
RETURNS TABLE (sub_id uuid, endpoint text, p256dh text, auth text, newest timestamptz, n integer, claim_token uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_token uuid := gen_random_uuid();
BEGIN
  RETURN QUERY
  WITH due AS (
    SELECT s.id, max(n.created_at) AS newest, count(*)::int AS cnt
    FROM public.push_subscriptions s
    JOIN public.users u ON u.id = s.user_id AND u.deleted_at IS NULL AND u.purged_at IS NULL
    JOIN public.notifications n ON n.user_id = s.user_id AND n.channel = 'in_app' AND n.read_at IS NULL
         AND n.created_at > s.last_notification_at AND (n.snoozed_until IS NULL OR n.snoozed_until <= now())
    WHERE s.claimed_until IS NULL OR s.claimed_until <= now()
    GROUP BY s.id ORDER BY min(n.created_at) LIMIT greatest(1, least(coalesce(p_limit, 50), 200))
  ), claimed AS (
    UPDATE public.push_subscriptions s
       SET claimed_until = now() + make_interval(secs => greatest(10, least(coalesce(p_claim_seconds, 120), 900))),
           claim_token = v_token
      FROM due d WHERE s.id = d.id AND (s.claimed_until IS NULL OR s.claimed_until <= now())
    RETURNING s.id, s.endpoint, s.p256dh, s.auth
  )
  SELECT c.id, c.endpoint, c.p256dh, c.auth, d.newest, d.cnt, v_token
  FROM claimed c JOIN due d ON d.id = c.id;
END $$;

CREATE OR REPLACE FUNCTION push_mark_claimed(p_sub uuid, p_up_to timestamptz, p_outcome text, p_token uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.push_mark(p_sub, p_up_to, p_outcome);
  UPDATE public.push_subscriptions SET claimed_until = NULL, claim_token = NULL
   WHERE id = p_sub AND claim_token = p_token;
END $$;

-- A7 ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION outbound_event_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved',
               'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted',
               'approval_due', 'sla_escalation', 'gate_passed', 'record_cancelled']::text[]
$$;

CREATE OR REPLACE FUNCTION gate_event_notify() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'automation.gate_event_enabled'), 'false') = 'true'
     AND NEW.created_by IS NOT NULL THEN
    PERFORM public.notify('gate_passed', 'warehouse', NEW.id, ARRAY[NEW.created_by],
      'Gate pass recorded / تم تسجيل مرور من البوابة', NULL, '/warehouse');
  END IF;
  RETURN NEW;
END $$;

DO $$ BEGIN
  IF to_regclass('public.wh_gate_log') IS NOT NULL THEN
    DROP TRIGGER IF EXISTS gate_event_notify ON wh_gate_log;
    CREATE TRIGGER gate_event_notify AFTER INSERT ON wh_gate_log
      FOR EACH ROW EXECUTE FUNCTION gate_event_notify();
  END IF;
END $$;

-- A8 ---------------------------------------------------------------------
CREATE OR REPLACE FUNCTION delivery_retry(p_kind text, p_id uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason is required' USING ERRCODE = 'check_violation'; END IF;
  IF p_kind = 'outbound' THEN
    UPDATE public.outbound_deliveries SET status = 'queued', attempts = 0, next_attempt_at = now(), last_error = NULL
     WHERE id = p_id AND status IN ('dead', 'blocked');
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_kind = 'push' THEN
    UPDATE public.push_subscriptions SET failed_count = 0, claimed_until = NULL, claim_token = NULL WHERE id = p_id;
    GET DIAGNOSTICS n = ROW_COUNT;
  ELSIF p_kind = 'mail' AND to_regprocedure('public.mail_retry(uuid,text)') IS NOT NULL THEN
    EXECUTE 'SELECT public.mail_retry($1, $2)' USING p_id, btrim(p_reason);
    n := 1;
  ELSE
    RAISE EXCEPTION 'unknown delivery kind' USING ERRCODE = 'check_violation';
  END IF;
  IF n = 0 THEN RAISE EXCEPTION 'delivery not retryable' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.log_audit_write('delivery_retry', 'delivery', p_id::text, NULL,
    jsonb_build_object('kind', p_kind), btrim(p_reason));
  RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'retried', true);
END $$;

-- A10 --------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_fallback (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  action text NOT NULL, entity_type text NOT NULL, entity_id text,
  before jsonb, after jsonb, reason text, error text,
  created_at timestamptz NOT NULL DEFAULT now(), replayed_at timestamptz
);
REVOKE ALL ON audit_fallback FROM PUBLIC;
ALTER TABLE audit_fallback ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_fallback FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_fallback_definer ON audit_fallback;
CREATE POLICY audit_fallback_definer ON audit_fallback FOR ALL TO pmis_definer USING (true) WITH CHECK (true);

CREATE OR REPLACE FUNCTION audit_write_safe(p_action text, p_entity_type text, p_entity_id text,
  p_before jsonb, p_after jsonb, p_reason text) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  RETURN public.log_audit_write(p_action, p_entity_type, p_entity_id, p_before, p_after, p_reason);
EXCEPTION WHEN OTHERS THEN
  INSERT INTO public.audit_fallback (action, entity_type, entity_id, before, after, reason, error)
  VALUES (left(coalesce(p_action, 'unknown'), 80), left(coalesce(p_entity_type, 'unknown'), 60),
          left(p_entity_id, 200), p_before, p_after, left(p_reason, 2000), left(SQLERRM, 500));
  RETURN -1;
END $$;

CREATE OR REPLACE FUNCTION audit_fallback_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('pending', (SELECT count(*) FROM public.audit_fallback WHERE replayed_at IS NULL),
    'items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.id DESC) FROM
      (SELECT id, action, entity_type, entity_id, error, created_at FROM public.audit_fallback
        WHERE replayed_at IS NULL ORDER BY id DESC LIMIT 100) x), '[]'::jsonb));
END $$;

-- Opportunity 1: automation health data door ------------------------------
CREATE OR REPLACE FUNCTION automation_health_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'outbound_enabled', public.outbound_enabled_now(),
    'gate_event_enabled', coalesce((SELECT value #>> '{}' FROM public.settings WHERE key = 'automation.gate_event_enabled'), 'false') = 'true',
    'outbound', (SELECT coalesce(jsonb_object_agg(status, c), '{}'::jsonb) FROM
      (SELECT status, count(*) c FROM public.outbound_deliveries GROUP BY status) s),
    'push_subscriptions', (SELECT count(*) FROM public.push_subscriptions),
    'push_claimed', (SELECT count(*) FROM public.push_subscriptions WHERE claimed_until > now()),
    'push_failing', (SELECT count(*) FROM public.push_subscriptions WHERE failed_count > 0),
    'audit_fallback_pending', (SELECT count(*) FROM public.audit_fallback WHERE replayed_at IS NULL),
    'jobs', coalesce((SELECT jsonb_agg(jsonb_build_object('code', code, 'is_active', is_active) ORDER BY code)
      FROM public.job_registry), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['push_claim_due(integer,integer)', 'push_mark_claimed(uuid,timestamptz,text,uuid)',
    'gate_event_notify()', 'delivery_retry(text,uuid,text)', 'audit_write_safe(text,text,text,jsonb,jsonb,text)',
    'audit_fallback_json()', 'automation_health_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  ALTER TABLE audit_fallback OWNER TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION push_claim_due(integer, integer), push_mark_claimed(uuid, timestamptz, text, uuid),
      delivery_retry(text, uuid, text), audit_write_safe(text, text, text, jsonb, jsonb, text),
      audit_fallback_json(), automation_health_json() TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, UPDATE ON public.audit_fallback TO pmis_reset_owner;
  END IF;
END $$;

-- data reset: audit_fallback is audit state, KEEP (patched in place, idempotent)
DO $$
DECLARE def text; marker text := '''local_credentials'',';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('audit_fallback' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
    EXECUTE replace(def, marker, marker || ' ''audit_fallback'',');
  END IF;
END $$;
