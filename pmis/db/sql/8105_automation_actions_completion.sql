-- 8105_automation_actions_completion: completes the automation rule builder actions (1169/1170/1778).
-- Mirror: db/sql/8105_automation_actions_completion.sql (byte-identical).
-- Existing notify/set_field/propose_version stay as they are. This adds assign, transition (submit only),
-- create_record and webhook (queued only; external delivery stays OFF) on the same canonical engine.
-- Settings: automation.actions {enabled:false, webhook_enabled:false, allowed_webhook_hosts:[], max_attempts}.
-- automation_action_queue is the idempotency + failure queue: RLS forced, seed-write policy only,
-- revoked from PUBLIC and the app role; written only by the definer functions below. LOG in the data reset.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO settings (key, value, description, updated_at)
VALUES ('automation.actions',
  '{"enabled": false, "webhook_enabled": false, "allowed_webhook_hosts": [], "max_attempts": 3, "assign": true, "transition": true, "create_record": true, "webhook": true}'::jsonb,
  'Automation rule actions (8105): assign, transition, create record and queued webhook. Off by default; webhook delivery off.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS automation_action_queue (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  rule_id         uuid REFERENCES automation_rules (id) ON DELETE SET NULL,
  record_id       uuid,
  action_kind     text NOT NULL CHECK (action_kind IN ('assign', 'transition', 'create_record', 'webhook')),
  payload         jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object' AND char_length(payload::text) <= 8000),
  idempotency_key text NOT NULL UNIQUE CHECK (char_length(idempotency_key) BETWEEN 8 AND 200),
  status          text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'done', 'failed')),
  attempts        integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_error      text CHECK (last_error IS NULL OR char_length(last_error) <= 1000),
  created_by      uuid REFERENCES users (id),
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now()
);
COMMENT ON TABLE automation_action_queue IS '8105: idempotency and failure queue for automation assign/transition/create_record/webhook actions. Webhook rows are queued only while external delivery is off.';
CREATE INDEX IF NOT EXISTS automation_action_queue_status_idx ON automation_action_queue (status, created_at);
ALTER TABLE automation_action_queue ENABLE ROW LEVEL SECURITY;
ALTER TABLE automation_action_queue FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_seed_write ON automation_action_queue;
CREATE POLICY rls_seed_write ON automation_action_queue FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

CREATE OR REPLACE FUNCTION automation_actions_policy() RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce((SELECT value FROM public.settings WHERE key = 'automation.actions'), '{}'::jsonb)
$$;

CREATE OR REPLACE FUNCTION automation_actions_require(p_kind text) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.automation_actions_policy();
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce((pol ->> 'enabled')::boolean, false) OR NOT coalesce((pol ->> p_kind)::boolean, true) THEN
    RAISE EXCEPTION 'automation action % is switched off in Settings', p_kind USING ERRCODE = 'insufficient_privilege';
  END IF;
END $$;

-- Claim an idempotency key. Returns false when the same effect was already claimed (a retry is a no-op).
CREATE OR REPLACE FUNCTION automation_queue_claim(p_kind text, p_record uuid, p_payload jsonb, p_key text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.automation_action_queue (record_id, action_kind, payload, idempotency_key, created_by)
  VALUES (p_record, p_kind, coalesce(p_payload, '{}'::jsonb), p_key, public.app_actor())
  ON CONFLICT (idempotency_key) DO NOTHING;
  RETURN FOUND;
END $$;

CREATE OR REPLACE FUNCTION automation_assign(p_record uuid, p_user uuid, p_key text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE;
BEGIN
  PERFORM public.automation_actions_require('assign');
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.reg_require_grant(rec.register_key, rec.region_id, 'edit');
  IF rec.state NOT IN ('entry', 'in_review', 'in_approval') THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = p_user AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN RETURN false; END IF;
  IF rec.region_id IS NOT NULL AND NOT public.wf_user_in_scope(p_user, rec.region_id) THEN RETURN false; END IF;
  IF NOT public.automation_queue_claim('assign', p_record, jsonb_build_object('user_id', p_user), p_key) THEN RETURN false; END IF;
  UPDATE public.register_records SET ball_in_court_user_id = p_user, updated_at = now() WHERE id = p_record;
  UPDATE public.automation_action_queue SET status = 'done', updated_at = now() WHERE idempotency_key = p_key;
  RETURN true;
END $$;

-- Submit only: automation never approves or rejects on a person's behalf.
CREATE OR REPLACE FUNCTION automation_transition(p_record uuid, p_action text, p_key text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE;
BEGIN
  PERFORM public.automation_actions_require('transition');
  IF p_action <> 'submit' THEN RAISE EXCEPTION 'automation transition is submit only' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.reg_require_grant(rec.register_key, rec.region_id, 'edit');
  IF rec.state <> 'entry' THEN RETURN false; END IF;
  IF NOT public.automation_queue_claim('transition', p_record, jsonb_build_object('action', p_action), p_key) THEN RETURN false; END IF;
  PERFORM public.reg_transition_record(p_record, rec.version, 'submit', 'Automation rule', false);
  UPDATE public.automation_action_queue SET status = 'done', updated_at = now() WHERE idempotency_key = p_key;
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION automation_create_record(p_source uuid, p_register text, p_data jsonb, p_key text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE src public.register_records%ROWTYPE; created text;
BEGIN
  PERFORM public.automation_actions_require('create_record');
  IF p_register !~ '^[a-z][a-z_]{1,30}$' OR jsonb_typeof(coalesce(p_data, '{}'::jsonb)) <> 'object' OR char_length(coalesce(p_data, '{}'::jsonb)::text) > 8000 THEN
    RAISE EXCEPTION 'invalid create_record params' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO src FROM public.register_records WHERE id = p_source;
  IF NOT FOUND OR NOT public.app_region_check(src.region_id) THEN RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.reg_require_grant(p_register, src.region_id, 'create');
  IF NOT public.automation_queue_claim('create_record', p_source, jsonb_build_object('register_key', p_register, 'data', p_data), p_key) THEN RETURN NULL; END IF;
  created := public.reg_save_record(p_register, NULL::uuid, NULL::int, src.site_id, NULL::text, p_data, NULL::jsonb, NULL::uuid, false)::text;
  UPDATE public.automation_action_queue SET status = 'done', updated_at = now() WHERE idempotency_key = p_key;
  RETURN created;
END $$;

-- Queued only. Nothing is sent while webhook_enabled is off; hosts must be allow-listed in Settings.
CREATE OR REPLACE FUNCTION automation_webhook_queue(p_record uuid, p_url text, p_payload jsonb, p_key text) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.automation_actions_policy(); host text;
BEGIN
  PERFORM public.automation_actions_require('webhook');
  -- The host is read from the authority only: no user info (@) and no backslash, an optional numeric port, then compared whole.
  IF coalesce(p_url, '') ~ '^https://[^/?#]*[@\\]' THEN
    RAISE EXCEPTION 'webhook url must not carry user info' USING ERRCODE = 'check_violation';
  END IF;
  host := lower(substring(coalesce(p_url, '') FROM '^https://([^/:?#@\\]+)(:[0-9]+)?(?:[/?#]|$)'));
  IF host IS NULL OR host = '' OR NOT (coalesce(pol -> 'allowed_webhook_hosts', '[]'::jsonb) ? host) THEN
    RAISE EXCEPTION 'webhook host is not allow-listed in Settings' USING ERRCODE = 'check_violation';
  END IF;
  RETURN public.automation_queue_claim('webhook', p_record,
    jsonb_build_object('url', p_url, 'payload', coalesce(p_payload, '{}'::jsonb),
      'delivery', CASE WHEN coalesce((pol ->> 'webhook_enabled')::boolean, false) THEN 'queued' ELSE 'held_off' END), p_key);
END $$;

CREATE OR REPLACE FUNCTION automation_queue_fail(p_key text, p_error text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pol jsonb := public.automation_actions_policy(); st text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  UPDATE public.automation_action_queue
     SET attempts = attempts + 1, last_error = left(coalesce(p_error, 'failed'), 1000), updated_at = now(),
         status = CASE WHEN attempts + 1 >= coalesce(nullif(pol ->> 'max_attempts', '')::integer, 3) THEN 'failed' ELSE 'queued' END
   WHERE idempotency_key = p_key AND status = 'queued' AND created_by = public.app_actor()
  RETURNING status INTO st;
  RETURN st;
END $$;

CREATE OR REPLACE FUNCTION automation_queue_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN jsonb_build_object('policy', public.automation_actions_policy(),
    'items', (SELECT coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'kind', q.action_kind, 'status', q.status,
      'attempts', q.attempts, 'last_error', q.last_error, 'record_id', q.record_id, 'created_at', q.created_at) ORDER BY q.created_at DESC), '[]'::jsonb)
      FROM (SELECT * FROM public.automation_action_queue ORDER BY created_at DESC LIMIT 100) q));
END $$;

-- Let the existing rule editor save the new action kinds on the same engine (in-place, idempotent).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_rule_save(uuid,jsonb,text,integer)'::regprocedure);
  IF position('''webhook''' IN def) = 0 THEN
    IF position('''notify'', ''set_field'', ''propose_version''' IN def) = 0 THEN
      RAISE EXCEPTION 'automation_rule_save: the action kind anchor was not found';
    END IF;
    def := replace(def, '''notify'', ''set_field'', ''propose_version''',
      '''notify'', ''set_field'', ''propose_version'', ''assign'', ''transition'', ''create_record'', ''webhook''');
    def := replace(def, 'Each action is notify, set_field or propose_version with its params.',
      'Each action is notify, set_field, propose_version, assign, transition, create_record or webhook with its params.');
    EXECUTE def;
  END IF;
END $$;

ALTER TABLE automation_action_queue OWNER TO pmis_definer;
REVOKE ALL ON automation_action_queue FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON automation_action_queue TO pmis_definer;
GRANT SELECT ON public.register_records, public.settings, public.users TO pmis_definer;
GRANT UPDATE (ball_in_court_user_id, updated_at) ON public.register_records TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['automation_actions_policy()', 'automation_actions_require(text)',
    'automation_queue_claim(text,uuid,jsonb,text)', 'automation_assign(uuid,uuid,text)',
    'automation_transition(uuid,text,text)', 'automation_create_record(uuid,text,jsonb,text)',
    'automation_webhook_queue(uuid,text,jsonb,text)', 'automation_queue_fail(text,text)', 'automation_queue_json()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE ALL ON automation_action_queue FROM pmis_app;
    GRANT EXECUTE ON FUNCTION automation_assign(uuid, uuid, text), automation_transition(uuid, text, text),
      automation_create_record(uuid, text, jsonb, text), automation_webhook_queue(uuid, text, jsonb, text),
      automation_queue_fail(text, text), automation_queue_json() TO pmis_app;
    REVOKE ALL ON FUNCTION automation_actions_policy(), automation_actions_require(text),
      automation_queue_claim(text, uuid, jsonb, text) FROM pmis_app;
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''automation_action_queue''' IN def) = 0 THEN
    IF position('''job_runs''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the log list anchor was not found'; END IF;
    def := replace(def, '''job_runs''', '''job_runs'', ''automation_action_queue''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.automation_action_queue TO pmis_reset_owner;
