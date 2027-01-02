-- 202701021317_scheduled_report_delivery_activation: DIRECT-ACT-46 on the existing
-- scheduled-export delivery (4251 + 9309 RLS), no parallel engine.
-- Mirror: pmis/db/sql/202701021317_scheduled_report_delivery_activation.sql.
-- One unified recipient list (email/push kinds) is read/written over the
-- 4251 storage; delivery gains enabled + format, an audited delete of the
-- delivery settings, a per-recipient results log (masked, no secret, no
-- report body), and a permission-scoped push-candidate search. The SMTP and
-- push secrets stay sealed in the central notifications settings (12225):
-- nothing here reads server environment or stores a secret, and a delivery
-- is reported sent only when that sealed channel is switched on and
-- complete (export_delivery_transport_ready). Additive. SAFE TO REPEAT.

ALTER TABLE public.export_schedule_deliveries
  ADD COLUMN IF NOT EXISTS enabled boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS format text NOT NULL DEFAULT 'xlsx';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'export_schedule_deliveries_format_ck') THEN
    ALTER TABLE public.export_schedule_deliveries
      ADD CONSTRAINT export_schedule_deliveries_format_ck CHECK (format IN ('xlsx', 'pdf', 'csv'));
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS public.export_schedule_delivery_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  schedule_id uuid NOT NULL,
  owner_id uuid NOT NULL REFERENCES public.users (id),
  run_id uuid,
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('scheduled', 'test', 'manual')),
  channel text NOT NULL CHECK (channel IN ('email', 'push')),
  recipient_masked text NOT NULL,
  status text NOT NULL CHECK (status IN ('queued', 'sent', 'failed', 'skipped')),
  attempts integer NOT NULL DEFAULT 1 CHECK (attempts >= 1),
  reason_code text,
  detail text,
  started_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS export_schedule_delivery_log_idx
  ON public.export_schedule_delivery_log (schedule_id, started_at DESC);
REVOKE ALL ON public.export_schedule_delivery_log FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.export_schedule_delivery_log TO sham_definer;
GRANT SELECT, UPDATE ON public.export_schedule_delivery_log TO pmis_reset_owner;
-- The results log is audit history (masked recipients, no secret, no report body):
-- KEEP in data_reset_plan(), like the delivery list itself (4251).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''export_schedule_delivery_log''' IN def) = 0 THEN
    IF position('''export_schedule_deliveries''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the keep list anchor was not found'; END IF;
    EXECUTE replace(def, '''export_schedule_deliveries''', '''export_schedule_deliveries'', ''export_schedule_delivery_log''');
  END IF;
END $$;
ALTER TABLE public.export_schedule_delivery_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.export_schedule_delivery_log FORCE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    DROP POLICY IF EXISTS rls_definer ON public.export_schedule_delivery_log;
    CREATE POLICY rls_definer ON public.export_schedule_delivery_log FOR ALL TO sham_definer USING (true) WITH CHECK (true);
  END IF;
END $$;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.export_schedule_delivery_log FROM sham_app, sham_app;
  ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE ALL ON public.export_schedule_delivery_log FROM sham_app;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.export_delivery_mask(p_kind text, p_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN p_kind = 'email' AND position('@' IN p_value) > 1
    THEN left(p_value, 1) || '***@' || split_part(p_value, '@', 2)
    ELSE 'user:' || left(p_value, 8) END
$$;

CREATE OR REPLACE FUNCTION public.export_schedule_delivery_json2(p_schedule_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); d public.export_schedule_deliveries%ROWTYPE;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO d FROM public.export_schedule_deliveries WHERE schedule_id = p_schedule_id AND owner_id = me;
  IF d.schedule_id IS NULL THEN
    RETURN jsonb_build_object('schedule_id', p_schedule_id, 'enabled', false, 'format', 'xlsx', 'push', false,
      'emails', '[]'::jsonb, 'user_ids', '[]'::jsonb, 'recipients', '[]'::jsonb, 'recipient_limit', 100);
  END IF;
  RETURN jsonb_build_object('schedule_id', d.schedule_id, 'enabled', d.enabled, 'format', d.format, 'push', d.push,
    'emails', to_jsonb(d.emails), 'user_ids', to_jsonb(d.user_ids),
    'recipients', coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'kind', x ->> 'address', x ->> 'user_id') FROM (
        SELECT jsonb_build_object('kind', 'email', 'address', e) AS x FROM unnest(d.emails) e
        UNION ALL SELECT jsonb_build_object('kind', 'push', 'user_id', u::text) FROM unnest(d.user_ids) u) s), '[]'::jsonb),
    'recipient_limit', 100);
END $$;

-- Unified save: recipients [{kind:email,address}|{kind:push,user_id}], deduped,
-- limit from settings exports.delivery_recipient_limit (default 100, 1..500),
-- push users must be active and hold reports view; whole list or nothing.
CREATE OR REPLACE FUNCTION public.export_schedule_delivery_save2(p_schedule_id uuid, p_recipients jsonb,
  p_enabled boolean, p_format text, p_push boolean) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); v_emails text[]; v_users uuid[]; v_limit int; v_count int; r jsonb;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
                 WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_schedule_id::text AND x ->> 'owner_id' = me::text) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF coalesce(p_format, 'xlsx') NOT IN ('xlsx', 'pdf', 'csv') THEN PERFORM public.wf_err('validation_failed'); END IF;
  SELECT least(500, greatest(1, coalesce((SELECT (value #>> '{}')::int FROM public.settings
    WHERE key = 'exports.delivery_recipient_limit'), 100))) INTO v_limit;
  SELECT coalesce(array_agg(DISTINCT lower(x ->> 'address')), '{}'::text[]) INTO v_emails
    FROM jsonb_array_elements(coalesce(p_recipients, '[]'::jsonb)) x WHERE x ->> 'kind' = 'email';
  SELECT coalesce(array_agg(DISTINCT (x ->> 'user_id')::uuid), '{}'::uuid[]) INTO v_users
    FROM jsonb_array_elements(coalesce(p_recipients, '[]'::jsonb)) x WHERE x ->> 'kind' = 'push';
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(p_recipients, '[]'::jsonb)) x
             WHERE x ->> 'kind' NOT IN ('email', 'push')) THEN PERFORM public.wf_err('validation_failed'); END IF;
  v_count := coalesce(array_length(v_emails, 1), 0) + coalesce(array_length(v_users, 1), 0);
  IF v_count > v_limit THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'Recipient limit exceeded: at most ' || v_limit || ' recipients.'));
  END IF;
  IF coalesce(p_enabled, true) AND v_count = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail',
      'An enabled delivery needs at least one recipient.'));
  END IF;
  FOR r IN SELECT value FROM jsonb_array_elements(coalesce(p_recipients, '[]'::jsonb)) LOOP
    IF r ->> 'kind' = 'email' AND NOT public.mail_address_ok(lower(r ->> 'address')) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'A valid email address.')));
    END IF;
    IF r ->> 'kind' = 'push' AND NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = (r ->> 'user_id')::uuid
        AND u.status = 'active' AND u.deleted_at IS NULL
        AND public.app_has_permission(u.id, 'reports', 'view'::"PermissionAction")) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/recipients', 'invalid', 'An active user holding read grants on the report.')));
    END IF;
  END LOOP;
  INSERT INTO public.export_schedule_deliveries (schedule_id, owner_id, emails, user_ids, push, enabled, format)
  VALUES (p_schedule_id, me, v_emails, v_users, coalesce(p_push, false), coalesce(p_enabled, true), coalesce(p_format, 'xlsx'))
  ON CONFLICT (schedule_id) DO UPDATE SET emails = EXCLUDED.emails, user_ids = EXCLUDED.user_ids, push = EXCLUDED.push,
    enabled = EXCLUDED.enabled, format = EXCLUDED.format, updated_at = clock_timestamp();
  PERFORM public.log_audit_write('export_schedule_delivery_save', 'export_schedule', p_schedule_id::text, NULL,
    jsonb_build_object('recipients', v_count, 'enabled', coalesce(p_enabled, true), 'format', coalesce(p_format, 'xlsx')), NULL);
  RETURN public.export_schedule_delivery_json2(p_schedule_id);
END $$;

-- Delete the delivery settings only (schedule and log stay), idempotent, audited.
CREATE OR REPLACE FUNCTION public.export_schedule_delivery_delete(p_schedule_id uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); v_count int := 0;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
                 WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_schedule_id::text AND x ->> 'owner_id' = me::text) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  SELECT coalesce(array_length(emails, 1), 0) + coalesce(array_length(user_ids, 1), 0) INTO v_count
    FROM public.export_schedule_deliveries WHERE schedule_id = p_schedule_id AND owner_id = me;
  DELETE FROM public.export_schedule_deliveries WHERE schedule_id = p_schedule_id AND owner_id = me;
  PERFORM public.log_audit_write('export_schedule_delivery_delete', 'export_schedule', p_schedule_id::text, NULL,
    jsonb_build_object('recipients_removed', coalesce(v_count, 0)), NULL);
  RETURN jsonb_build_object('schedule_id', p_schedule_id, 'deleted', true, 'recipients_removed', coalesce(v_count, 0));
END $$;

CREATE OR REPLACE FUNCTION public.export_schedule_delivery_log_record(p_schedule_id uuid, p_run_id uuid,
  p_trigger text, p_channel text, p_kind text, p_value text, p_status text, p_reason text, p_detail text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); v_id uuid;
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
                 WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_schedule_id::text AND x ->> 'owner_id' = me::text) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  INSERT INTO public.export_schedule_delivery_log
    (schedule_id, owner_id, run_id, trigger_kind, channel, recipient_masked, status, reason_code, detail, finished_at)
  VALUES (p_schedule_id, me, p_run_id, p_trigger, p_channel, public.export_delivery_mask(p_kind, p_value),
    p_status, p_reason, left(p_detail, 500), CASE WHEN p_status = 'queued' THEN NULL ELSE clock_timestamp() END)
  RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'recipient_masked', public.export_delivery_mask(p_kind, p_value),
    'channel', p_channel, 'status', p_status, 'reason_code', p_reason);
END $$;

CREATE OR REPLACE FUNCTION public.export_schedule_delivery_log_json(p_schedule_id uuid,
  p_status text, p_channel text, p_limit int, p_offset int) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(row_to_json(l)::jsonb ORDER BY l.started_at DESC) FROM (
      SELECT id, run_id, trigger_kind AS trigger, channel, recipient_masked, status, attempts, reason_code,
             detail, started_at, finished_at
      FROM public.export_schedule_delivery_log
      WHERE schedule_id = p_schedule_id AND owner_id = me
        AND (p_status IS NULL OR status = p_status) AND (p_channel IS NULL OR channel = p_channel)
      ORDER BY started_at DESC LIMIT least(100, greatest(1, coalesce(p_limit, 50)))
      OFFSET greatest(0, coalesce(p_offset, 0))) l), '[]'::jsonb));
END $$;

-- Push candidates: active users holding reports view, name search >= 2 chars,
-- at most 20, id + display name only; outside scope looks exactly like absent.
CREATE OR REPLACE FUNCTION public.export_schedule_delivery_candidates(p_schedule_id uuid, p_q text)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
                 WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_schedule_id::text AND x ->> 'owner_id' = me::text) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  IF length(btrim(coalesce(p_q, ''))) < 2 THEN RETURN jsonb_build_object('items', '[]'::jsonb); END IF;
  RETURN jsonb_build_object('items', coalesce((SELECT jsonb_agg(jsonb_build_object('user_id', u.id, 'display_name', u.display_name)
      ORDER BY u.display_name) FROM (
      SELECT id, display_name FROM public.users
      WHERE status = 'active' AND deleted_at IS NULL AND display_name ILIKE '%' || btrim(p_q) || '%'
        AND public.app_has_permission(id, 'reports', 'view'::"PermissionAction")
      ORDER BY display_name LIMIT 20) u), '[]'::jsonb));
END $$;

-- Finish one delivery attempt: a test row recorded as queued at start is closed
-- in place with its final state; a scheduled attempt (no queued row) is inserted
-- with its final state. One row per recipient and channel, masked, no secret.
CREATE OR REPLACE FUNCTION public.export_schedule_delivery_log_finish(p_schedule_id uuid, p_run_id uuid,
  p_trigger text, p_channel text, p_kind text, p_value text, p_status text, p_reason text, p_detail text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor(); v_id uuid; v_masked text := public.export_delivery_mask(p_kind, p_value);
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.settings s, jsonb_array_elements(s.value -> 'items') x
                 WHERE s.key = 'master_export.schedules' AND x ->> 'id' = p_schedule_id::text AND x ->> 'owner_id' = me::text) THEN
    PERFORM public.wf_err('not_found');
  END IF;
  UPDATE public.export_schedule_delivery_log l
     SET status = p_status, reason_code = p_reason, detail = left(p_detail, 500),
         finished_at = clock_timestamp()
   WHERE l.id = (SELECT id FROM public.export_schedule_delivery_log
                  WHERE schedule_id = p_schedule_id AND owner_id = me AND run_id = p_run_id
                    AND channel = p_channel AND recipient_masked = v_masked AND status = 'queued'
                  ORDER BY started_at DESC LIMIT 1)
  RETURNING l.id INTO v_id;
  IF v_id IS NULL THEN
    INSERT INTO public.export_schedule_delivery_log
      (schedule_id, owner_id, run_id, trigger_kind, channel, recipient_masked, status, reason_code, detail, finished_at)
    VALUES (p_schedule_id, me, p_run_id, p_trigger, p_channel, v_masked,
      p_status, p_reason, left(p_detail, 500), clock_timestamp())
    RETURNING id INTO v_id;
  END IF;
  RETURN jsonb_build_object('id', v_id, 'recipient_masked', v_masked,
    'channel', p_channel, 'status', p_status, 'reason_code', p_reason);
END $$;

-- Sealed-transport readiness for one delivery channel: true only when the
-- central Settings row (12225) is switched on and complete, with its secret
-- sealed where the channel needs one. A boolean only: no config value and
-- no secret ever leaves this door, and server-environment values are never
-- read, so an environment-only setup is not ready. The API additionally
-- requires the central runtime itself to be effective, which is what makes
-- an unseal failure or a cleared secret fail closed.
CREATE OR REPLACE FUNCTION public.export_delivery_transport_ready(p_channel text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t public.notification_transport_settings;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.notification_transport_settings WHERE channel = p_channel;
  IF NOT FOUND OR NOT t.enabled THEN RETURN false; END IF;
  IF p_channel = 'smtp' THEN
    RETURN coalesce(t.config ->> 'host', '') <> ''
      AND CASE WHEN jsonb_typeof(t.config -> 'port') = 'number'
            THEN (t.config ->> 'port')::integer BETWEEN 1 AND 65535 ELSE false END
      AND coalesce(t.config ->> 'tls', '') IN ('starttls', 'tls', 'none')
      AND coalesce(t.config ->> 'from', '') <> ''
      AND (coalesce(t.config ->> 'username', '') = '' OR t.secret_enc IS NOT NULL);
  END IF;
  IF p_channel = 'vapid' THEN
    RETURN coalesce(t.config ->> 'public_key', '') <> ''
      AND coalesce(t.config ->> 'subject', '') <> ''
      AND t.secret_enc IS NOT NULL;
  END IF;
  RETURN false;
END $$;

-- The push leg reports its real state instead of failing silently (4251 wrote
-- the in-app notice and returned nothing): 'sent' only when the sealed VAPID
-- channel is switched on and complete and the recipient holds a push
-- subscription the central worker can reach, 'push_not_activated' when that
-- sealed channel is off or incomplete (a subscription alone is never sent),
-- 'no_subscription' when the in-app notice stands but no browser is
-- subscribed, 'inactive' when no notice is written. The push secret stays
-- sealed in the central settings; nothing here reads it or any server
-- environment.
DROP FUNCTION IF EXISTS public.export_delivery_notify(uuid, text, text, text);
CREATE FUNCTION public.export_delivery_notify(p_user_id uuid, p_title text, p_body text, p_link text) RETURNS text
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.export_schedule_deliveries d WHERE d.owner_id = me AND d.push AND p_user_id = ANY(d.user_ids)) THEN
    RAISE EXCEPTION 'not on your delivery list' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.users WHERE id = p_user_id AND status = 'active' AND deleted_at IS NULL AND NOT is_break_glass) THEN
    RETURN 'inactive';
  END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  VALUES (p_user_id, 'in_app', 'export_ready', left(p_title, 200), left(p_body, 2000), left(p_link, 500), 'exports');
  IF NOT public.export_delivery_transport_ready('vapid') THEN
    RETURN 'push_not_activated';
  END IF;
  IF EXISTS (SELECT 1 FROM public.push_subscriptions WHERE user_id = p_user_id) THEN
    RETURN 'sent';
  END IF;
  RETURN 'no_subscription';
END $$;

-- The due-run list now carries enabled/format so a switched-off delivery never sends.
CREATE OR REPLACE FUNCTION public.export_schedule_deliveries_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE me uuid := public.app_actor();
BEGIN
  IF me IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN coalesce((SELECT jsonb_object_agg(d.schedule_id::text, jsonb_build_object('emails', d.emails,
      'user_ids', d.user_ids, 'push', d.push, 'enabled', d.enabled, 'format', d.format))
    FROM public.export_schedule_deliveries d WHERE d.owner_id = me), '{}'::jsonb);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'export_delivery_mask(text,text)',
      'export_schedule_delivery_json2(uuid)',
      'export_schedule_delivery_save2(uuid,jsonb,boolean,text,boolean)',
      'export_schedule_delivery_delete(uuid)',
      'export_schedule_delivery_log_record(uuid,uuid,text,text,text,text,text,text,text)',
      'export_schedule_delivery_log_json(uuid,text,text,int,int)',
      'export_schedule_delivery_candidates(uuid,text)', 'export_schedule_deliveries_json()',
      'export_schedule_delivery_log_finish(uuid,uuid,text,text,text,text,text,text,text)',
      'export_delivery_notify(uuid,text,text,text)',
      'export_delivery_transport_ready(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION
      export_schedule_delivery_json2(uuid),
      export_schedule_delivery_save2(uuid, jsonb, boolean, text, boolean),
      export_schedule_delivery_delete(uuid),
      export_schedule_delivery_log_record(uuid, uuid, text, text, text, text, text, text, text),
      export_schedule_delivery_log_json(uuid, text, text, int, int),
      export_schedule_delivery_candidates(uuid, text), export_schedule_deliveries_json(),
      export_schedule_delivery_log_finish(uuid, uuid, text, text, text, text, text, text, text),
      export_delivery_notify(uuid, text, text, text),
      export_delivery_transport_ready(text) TO sham_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION
      export_schedule_delivery_json2(uuid),
      export_schedule_delivery_save2(uuid, jsonb, boolean, text, boolean),
      export_schedule_delivery_delete(uuid),
      export_schedule_delivery_log_record(uuid, uuid, text, text, text, text, text, text, text),
      export_schedule_delivery_log_json(uuid, text, text, int, int),
      export_schedule_delivery_candidates(uuid, text), export_schedule_deliveries_json(),
      export_schedule_delivery_log_finish(uuid, uuid, text, text, text, text, text, text, text),
      export_delivery_notify(uuid, text, text, text),
      export_delivery_transport_ready(text) TO sham_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('scheduled_report_delivery_activation_applied', 'workflow', NULL,
        jsonb_build_object('migration', 9994, 'tables', jsonb_build_array('export_schedule_deliveries', 'export_schedule_delivery_log')),
        'Scheduled reports: unified recipients, enable/format, delivery delete, per-recipient results log and scoped push candidates (migration 9994).');
