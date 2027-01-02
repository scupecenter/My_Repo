-- 202701021411_external_monitoring (ARCH46-21): shipped external monitoring on an
-- independent channel. Until now every alert travelled inside the system it
-- reported on (in-app, mail, client-error escalation 9373): if the process,
-- the database or the mail path died, nothing outside ever heard. This ships
-- the missing piece, activation-only: an admin pastes two https URLs in
-- Settings > System health and switches it on; no code afterwards.
--   heartbeat_url  dead-man ping to an external monitor (silence alerts there)
--   alert_url      separate webhook for down / escalate / recovery messages
-- Both URLs are credentials: stored sealed (encrypted by the API vault, the
-- *_enc fields below), never returned by any door, never logged, never in a
-- payload. Settings (observability.external_monitoring, off by default):
-- interval, failure threshold, alert cooldown, escalation ladder, retention,
-- timeout, recovery alert, health-words inclusion. State and every delivery
-- attempt are rows (dedupe key per event+minute), purged by retention through
-- the job-only door. Mirror: db/sql/202701021411_external_monitoring.sql
-- (kept byte-identical to the prisma migration).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('observability.external_monitoring',
  '{"enabled": false, "heartbeat_interval_minutes": 5, "failure_threshold": 3, "alert_cooldown_minutes": 60, "escalation_after_minutes": 60, "escalation_repeat_minutes": 240, "escalation_max_repeats": 3, "retention_days": 90, "timeout_ms": 5000, "alert_on_recovery": true, "include_health_words": true, "heartbeat_url_enc": null, "alert_url_enc": null}'::jsonb,
  'External independent monitoring (12621): sealed heartbeat/alert URLs, threshold, cooldown, escalation, retention. Changed only through admin_set_external_monitor_settings.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.external_monitor_state (
  id integer PRIMARY KEY CHECK (id = 1),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  down_since timestamptz,
  last_ok_at timestamptz,
  last_fail_at timestamptz,
  last_alert_at timestamptz,
  escalation_count integer NOT NULL DEFAULT 0 CHECK (escalation_count >= 0),
  next_escalation_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.external_monitor_state (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.external_monitor_pings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  at timestamptz NOT NULL DEFAULT now(),
  kind text NOT NULL CHECK (kind IN ('heartbeat', 'alert', 'escalate', 'recovery', 'test')),
  ok boolean NOT NULL,
  status_code integer CHECK (status_code IS NULL OR status_code BETWEEN 100 AND 599),
  error_code text CHECK (error_code IS NULL OR error_code ~ '^[a-z_]{1,40}$'),
  latency_ms integer CHECK (latency_ms IS NULL OR latency_ms >= 0),
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt BETWEEN 1 AND 3),
  delivery_state text NOT NULL DEFAULT 'delivered'
    CHECK (delivery_state IN ('delivered', 'retry_pending', 'dead_letter', 'not_configured')),
  dedupe_key text NOT NULL UNIQUE
);
CREATE INDEX IF NOT EXISTS external_monitor_pings_at_idx ON public.external_monitor_pings (at DESC);
CREATE INDEX IF NOT EXISTS external_monitor_pings_dead_idx ON public.external_monitor_pings (delivery_state, at DESC) WHERE delivery_state = 'dead_letter';

ALTER TABLE public.external_monitor_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_monitor_state FORCE ROW LEVEL SECURITY;
ALTER TABLE public.external_monitor_pings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_monitor_pings FORCE ROW LEVEL SECURITY;

DO $$
DECLARE roles text; t text;
BEGIN
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'sham_app', 'sham_migrator', 'sham_migrator',
                      'sham_reset_owner', 'sham_reset_owner', 'sham_definer', 'sham_definer',
                      'sham_identity_owner', 'sham_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN RAISE EXCEPTION '12621: no application/owner role exists'; END IF;
  FOREACH t IN ARRAY ARRAY['external_monitor_state', 'external_monitor_pings'] LOOP
    EXECUTE format('DROP POLICY IF EXISTS rls_select ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_select ON public.%I FOR SELECT TO %s TO sham_app, pmis_app
  USING (public.app_actor() IS NOT NULL OR public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_insert ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_insert ON public.%I FOR INSERT TO %s TO sham_app, pmis_app
  WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_update ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_update ON public.%I FOR UPDATE TO %s TO sham_app, pmis_app
  USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('DROP POLICY IF EXISTS rls_delete ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_delete ON public.%I FOR DELETE TO %s TO sham_app, pmis_app
  USING (public.app_is_seeding())', t, roles);
  END LOOP;
END $$;

-- Non-secret configuration with safe defaults and clamps. The sealed URLs are
-- deliberately absent here; only external_monitor_cfg_for_job() returns them,
-- and only to the signed job (or the admin test door path in the API).
CREATE OR REPLACE FUNCTION external_monitor_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'observability.external_monitoring';
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'heartbeat_interval_minutes', least(greatest(coalesce((v ->> 'heartbeat_interval_minutes')::int, 5), 1), 60),
    'failure_threshold', least(greatest(coalesce((v ->> 'failure_threshold')::int, 3), 1), 100),
    'alert_cooldown_minutes', least(greatest(coalesce((v ->> 'alert_cooldown_minutes')::int, 60), 1), 10080),
    'escalation_after_minutes', least(greatest(coalesce((v ->> 'escalation_after_minutes')::int, 60), 5), 10080),
    'escalation_repeat_minutes', least(greatest(coalesce((v ->> 'escalation_repeat_minutes')::int, 240), 15), 10080),
    'escalation_max_repeats', least(greatest(coalesce((v ->> 'escalation_max_repeats')::int, 3), 0), 20),
    'retention_days', least(greatest(coalesce((v ->> 'retention_days')::int, 90), 7), 3650),
    'timeout_ms', least(greatest(coalesce((v ->> 'timeout_ms')::int, 5000), 500), 30000),
    'alert_on_recovery', coalesce((v ->> 'alert_on_recovery')::boolean, true),
    'include_health_words', coalesce((v ->> 'include_health_words')::boolean, true),
    'has_heartbeat_url', coalesce(v ->> 'heartbeat_url_enc', '') <> '',
    'has_alert_url', coalesce(v ->> 'alert_url_enc', '') <> '',
    'providers', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'provider', e ->> 'provider',
      'enabled', coalesce((e ->> 'enabled')::boolean, false),
      'base_url', coalesce(e ->> 'base_url', ''),
      'routing_key', coalesce(e ->> 'routing_key', ''),
      'project_id', coalesce(e ->> 'project_id', ''),
      'secret_configured', coalesce(e ->> 'secret_enc', '') <> '')
      ORDER BY e ->> 'provider')
    FROM jsonb_array_elements(coalesce(v -> 'providers', '[]'::jsonb)) e), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION external_monitor_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE st jsonb;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT to_jsonb(s) INTO st FROM public.external_monitor_state s WHERE s.id = 1;
  RETURN public.external_monitor_cfg() || jsonb_build_object(
    'can_edit', public.app_actor_is_admin('settings', 'edit'),
    'state', coalesce(st, '{}'::jsonb),
    'recent', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.at DESC) FROM
      (SELECT at, kind, ok, status_code, error_code, latency_ms, attempt, delivery_state
         FROM public.external_monitor_pings ORDER BY at DESC LIMIT 20) x), '[]'::jsonb),
    'dead_letter_count', (SELECT count(*)::int FROM public.external_monitor_pings
       WHERE delivery_state = 'dead_letter'
         AND at > now() - make_interval(days => (public.external_monitor_cfg() ->> 'retention_days')::int)));
END $$;

-- Save: partial fields keep current values; heartbeat_url_enc / alert_url_enc
-- arrive already sealed by the API (empty string clears, absent keeps). The
-- audit row records only the non-secret before/after plus has_* flags. The
-- audit write is in this same transaction: if log_audit_write fails, the
-- whole save rolls back — a settings change is never unaudited or silent.
CREATE OR REPLACE FUNCTION admin_set_external_monitor_settings(p jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; raw jsonb; nxt jsonb; bad text; k text;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 OR char_length(btrim(p_reason)) > 1000 THEN
    RAISE EXCEPTION 'a reason of 3 to 1000 characters is required' USING ERRCODE = 'check_violation'; END IF;
  IF p IS NULL OR jsonb_typeof(p) <> 'object' THEN
    RAISE EXCEPTION 'invalid external monitoring settings' USING ERRCODE = 'check_violation'; END IF;
  SELECT string_agg(key, ', ') INTO bad FROM jsonb_object_keys(p) key
   WHERE key NOT IN ('enabled','heartbeat_interval_minutes','failure_threshold','alert_cooldown_minutes',
                     'escalation_after_minutes','escalation_repeat_minutes','escalation_max_repeats',
                     'retention_days','timeout_ms','alert_on_recovery','include_health_words',
                     'heartbeat_url_enc','alert_url_enc','providers');
  IF bad IS NOT NULL THEN
    RAISE EXCEPTION 'unknown external monitoring settings: %', bad USING ERRCODE = 'check_violation'; END IF;
  cur := public.external_monitor_cfg();
  SELECT value INTO raw FROM public.settings WHERE key = 'observability.external_monitoring';
  nxt := (cur - 'has_heartbeat_url' - 'has_alert_url' - 'providers') || jsonb_build_object(
    'heartbeat_url_enc', raw -> 'heartbeat_url_enc',
    'alert_url_enc', raw -> 'alert_url_enc',
    'providers', coalesce(raw -> 'providers', '[]'::jsonb));
  FOREACH k IN ARRAY ARRAY['enabled','alert_on_recovery','include_health_words'] LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) <> 'boolean' THEN
        RAISE EXCEPTION 'invalid external monitoring settings: % is true or false', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k], p -> k);
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['heartbeat_interval_minutes','failure_threshold','alert_cooldown_minutes',
                           'escalation_after_minutes','escalation_repeat_minutes','escalation_max_repeats',
                           'retention_days','timeout_ms'] LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) <> 'number' OR (p ->> k) !~ '^[0-9]+$' THEN
        RAISE EXCEPTION 'invalid external monitoring settings: % is a whole number', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k], to_jsonb((p ->> k)::int));
    END IF;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['heartbeat_url_enc','alert_url_enc'] LOOP
    IF p ? k THEN
      IF jsonb_typeof(p -> k) NOT IN ('string', 'null') OR char_length(coalesce(p ->> k, '')) > 4000 THEN
        RAISE EXCEPTION 'invalid external monitoring settings: %', k USING ERRCODE = 'check_violation'; END IF;
      nxt := jsonb_set(nxt, ARRAY[k],
        CASE WHEN coalesce(p ->> k, '') = '' THEN 'null'::jsonb ELSE p -> k END);
    END IF;
  END LOOP;
  IF p ? 'providers' THEN
    IF jsonb_typeof(p -> 'providers') <> 'array' OR jsonb_array_length(p -> 'providers') > 7 THEN
      RAISE EXCEPTION 'invalid external monitoring providers' USING ERRCODE = 'check_violation'; END IF;
    nxt := jsonb_set(nxt, ARRAY['providers'], p -> 'providers');
  END IF;
  IF (nxt ->> 'heartbeat_interval_minutes')::int NOT BETWEEN 1 AND 60
     OR (nxt ->> 'failure_threshold')::int NOT BETWEEN 1 AND 100
     OR (nxt ->> 'alert_cooldown_minutes')::int NOT BETWEEN 1 AND 10080
     OR (nxt ->> 'escalation_after_minutes')::int NOT BETWEEN 5 AND 10080
     OR (nxt ->> 'escalation_repeat_minutes')::int NOT BETWEEN 15 AND 10080
     OR (nxt ->> 'escalation_max_repeats')::int NOT BETWEEN 0 AND 20
     OR (nxt ->> 'retention_days')::int NOT BETWEEN 7 AND 3650
     OR (nxt ->> 'timeout_ms')::int NOT BETWEEN 500 AND 30000 THEN
    RAISE EXCEPTION 'invalid external monitoring settings' USING ERRCODE = 'check_violation'; END IF;
  IF (nxt ->> 'enabled')::boolean
     AND coalesce(nxt ->> 'heartbeat_url_enc', '') = ''
     AND coalesce(nxt ->> 'alert_url_enc', '') = ''
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(coalesce(nxt -> 'providers', '[]'::jsonb)) e
                      WHERE coalesce((e ->> 'enabled')::boolean, false)) THEN
    RAISE EXCEPTION 'external monitoring needs a heartbeat or alert URL or an enabled monitoring provider before it can be enabled'
      USING ERRCODE = 'check_violation'; END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('observability.external_monitoring', nxt,
    'External independent monitoring (12621): sealed heartbeat/alert URLs, threshold, cooldown, escalation, retention. Changed only through admin_set_external_monitor_settings.',
    public.app_actor(), now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value,
    updated_by = EXCLUDED.updated_by, updated_at = now();
  PERFORM public.log_audit_write('external_monitor_settings_update', 'setting',
    'observability.external_monitoring', cur,
    (nxt - 'heartbeat_url_enc' - 'alert_url_enc' - 'providers') || jsonb_build_object(
      'has_heartbeat_url', coalesce(nxt ->> 'heartbeat_url_enc', '') <> '',
      'has_alert_url', coalesce(nxt ->> 'alert_url_enc', '') <> '',
      'providers', coalesce((SELECT jsonb_agg(jsonb_build_object(
          'provider', e ->> 'provider',
          'enabled', coalesce((e ->> 'enabled')::boolean, false),
          'secret_configured', coalesce(e ->> 'secret_enc', '') <> ''))
        FROM jsonb_array_elements(coalesce(nxt -> 'providers', '[]'::jsonb)) e), '[]'::jsonb)),
    btrim(p_reason));
  RETURN public.external_monitor_settings_json();
END $$;

-- The sealed URLs leave the database only to the signed monitoring job, or to
-- a settings-edit admin running the connection test from the screen.
CREATE OR REPLACE FUNCTION external_monitor_cfg_for_job() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF NOT ((public.app_ctx() ->> 'via' = 'job'
           AND public.app_ctx_get('job_name') = 'external_monitor')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'The sealed external monitoring URLs are read only by its job or a settings admin test.';
  END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'observability.external_monitoring';
  RETURN public.external_monitor_cfg() || jsonb_build_object(
    'heartbeat_url_enc', v -> 'heartbeat_url_enc',
    'alert_url_enc', v -> 'alert_url_enc',
    'providers_enc', coalesce(v -> 'providers', '[]'::jsonb),
    'state', coalesce((SELECT to_jsonb(s) FROM public.external_monitor_state s WHERE s.id = 1), '{}'::jsonb));
END $$;

-- Connection-test audit: a settings-edit admin, audited before anything is
-- sent; if log_audit_write fails the test never leaves. Flags only, no URLs.
CREATE OR REPLACE FUNCTION external_monitor_test_audit() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  cfg := public.external_monitor_cfg();
  IF EXISTS (SELECT 1 FROM public.external_monitor_pings
              WHERE kind = 'test' AND at > now() - interval '60 seconds') THEN
    RAISE EXCEPTION 'wait a minute between external monitoring test sends'
      USING ERRCODE = 'check_violation'; END IF;
  PERFORM public.log_audit_write('external_monitor_test', 'setting',
    'observability.external_monitoring',
    jsonb_build_object('has_heartbeat_url', cfg -> 'has_heartbeat_url', 'has_alert_url', cfg -> 'has_alert_url'),
    jsonb_build_object('has_heartbeat_url', cfg -> 'has_heartbeat_url', 'has_alert_url', cfg -> 'has_alert_url'),
    'External monitoring connection test sent from Settings > System health.');
  RETURN jsonb_build_object('ok', true);
END $$;

-- Record one delivery attempt and fold it into the state, atomically. Job-only
-- (the admin test records through the same job context in the API). The dedupe
-- key makes a retried cycle a no-op instead of a second external message; the
-- state folds once, on the final inserted attempt (never on retry_pending,
-- never on a deduped row). p_ok is the transport outcome; p_health_ok, when
-- given, is the cycle outcome (transport AND health words) the state folds on,
-- so a delivered heartbeat during a health failure is delivered, not dead.
DROP FUNCTION IF EXISTS external_monitor_record(text,boolean,integer,text,integer,integer,text,integer,text);
CREATE OR REPLACE FUNCTION external_monitor_record(
  p_kind text, p_ok boolean, p_status integer, p_error text, p_latency integer,
  p_failures integer, p_action text,
  p_attempt integer DEFAULT 1, p_delivery_state text DEFAULT 'delivered',
  p_health_ok boolean DEFAULT NULL, p_dedupe_key text DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb; inserted boolean; cycle_ok boolean;
BEGIN
  PERFORM public.arc19_caller_check('external_monitor_record');
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'external_monitor' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'External monitoring results are recorded only by its job.';
  END IF;
  IF p_kind NOT IN ('heartbeat', 'alert', 'escalate', 'recovery', 'test')
     OR p_action NOT IN ('none', 'alert', 'escalate', 'recovery')
     OR coalesce(p_attempt, 0) NOT BETWEEN 1 AND 3
     OR coalesce(p_delivery_state, '') NOT IN ('delivered', 'retry_pending', 'dead_letter', 'not_configured')
     OR (p_delivery_state = 'delivered' AND NOT (p_ok AND coalesce(p_status, 0) BETWEEN 200 AND 299))
     OR (p_delivery_state IN ('retry_pending', 'dead_letter') AND p_ok)
     OR (p_delivery_state = 'retry_pending' AND p_attempt >= 3)
     OR coalesce(p_latency, -1) NOT BETWEEN 0 AND 120000
     OR coalesce(p_failures, -1) NOT BETWEEN 0 AND 100000
     OR coalesce(p_error, '') NOT IN ('', 'http_status', 'unreachable', 'url_refused', 'no_target', 'no_heartbeat')
     OR (p_dedupe_key IS NOT NULL AND p_dedupe_key !~ '^[A-Za-z0-9:_-]{1,200}$') THEN
    RAISE EXCEPTION 'invalid external monitoring record' USING ERRCODE = 'check_violation'; END IF;
  cfg := public.external_monitor_cfg();
  INSERT INTO public.external_monitor_pings (kind, ok, status_code, error_code, latency_ms, attempt, delivery_state, dedupe_key)
  VALUES (p_kind, p_ok, p_status, nullif(p_error, ''), p_latency, p_attempt, p_delivery_state,
          coalesce(nullif(p_dedupe_key, ''),
            p_kind || ':' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') || ':' || p_attempt::text))
  ON CONFLICT (dedupe_key) DO NOTHING
  RETURNING true INTO inserted;
  cycle_ok := coalesce(p_health_ok, p_ok);
  IF p_kind = 'heartbeat' AND coalesce(inserted, false) AND p_delivery_state <> 'retry_pending' THEN
    UPDATE public.external_monitor_state SET
      consecutive_failures = greatest(coalesce(p_failures, 0), 0),
      -- A recovery message is still owed while down_since stands: keep it (and
      -- the escalation ladder) until the recovery delivery itself is delivered,
      -- so a dead-lettered recovery is retried next cycle, never silent.
      down_since = CASE WHEN cycle_ok AND NOT ((cfg ->> 'alert_on_recovery')::boolean AND down_since IS NOT NULL) THEN NULL
                        WHEN cycle_ok THEN down_since
                        WHEN coalesce(p_failures, 0) >= (cfg ->> 'failure_threshold')::int
                          THEN coalesce(down_since, now()) ELSE down_since END,
      last_ok_at = CASE WHEN cycle_ok THEN now() ELSE last_ok_at END,
      last_fail_at = CASE WHEN cycle_ok THEN last_fail_at ELSE now() END,
      escalation_count = CASE WHEN cycle_ok AND NOT ((cfg ->> 'alert_on_recovery')::boolean AND down_since IS NOT NULL) THEN 0 ELSE escalation_count END,
      next_escalation_at = CASE WHEN cycle_ok AND NOT ((cfg ->> 'alert_on_recovery')::boolean AND down_since IS NOT NULL) THEN NULL ELSE next_escalation_at END,
      updated_at = now()
     WHERE id = 1;
  END IF;
  IF p_action = 'alert' AND coalesce(inserted, false) AND p_delivery_state = 'delivered' THEN
    UPDATE public.external_monitor_state SET last_alert_at = now(), escalation_count = 0,
      next_escalation_at = now() + make_interval(mins => (cfg ->> 'escalation_after_minutes')::int),
      updated_at = now() WHERE id = 1;
  ELSIF p_action = 'escalate' AND coalesce(inserted, false) AND p_delivery_state = 'delivered' THEN
    UPDATE public.external_monitor_state SET last_alert_at = now(),
      escalation_count = escalation_count + 1,
      next_escalation_at = now() + make_interval(mins => (cfg ->> 'escalation_repeat_minutes')::int),
      updated_at = now() WHERE id = 1;
  ELSIF p_action = 'recovery' AND coalesce(inserted, false) AND p_delivery_state = 'delivered' THEN
    UPDATE public.external_monitor_state SET down_since = NULL, escalation_count = 0,
      next_escalation_at = NULL, updated_at = now() WHERE id = 1;
  END IF;
  -- The ONE outbox (point 8): alert/escalate/recovery and every dead letter
  -- enter automation_event_outbox exactly once (dedupe key), beside the
  -- delivery log row; no parallel queue is created.
  IF coalesce(inserted, false)
     AND (p_action IN ('alert', 'escalate', 'recovery') OR p_delivery_state = 'dead_letter')
     AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('external_monitoring',
        CASE WHEN p_delivery_state = 'dead_letter' AND p_action = 'none'
             THEN 'monitoring_dead_letter' ELSE 'monitoring_' || p_action END,
        jsonb_build_object('kind', p_kind, 'action', p_action, 'ok', p_ok,
          'status_code', p_status, 'error_code', p_error, 'attempt', p_attempt,
          'delivery_state', p_delivery_state, 'consecutive_failures', p_failures,
          'label_en', 'External monitoring ' || p_action,
          'label_ar', 'المراقبة الخارجية ' || p_action,
          'link', '/settings/system-health'),
        'monitoring:' || coalesce(nullif(p_dedupe_key, ''),
          p_kind || ':' || to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') || ':' || p_attempt::text));
    EXCEPTION WHEN OTHERS THEN RAISE WARNING '[p1] swallowed SQL error: %', SQLERRM;
    END;
  END IF;
  RETURN jsonb_build_object('recorded', coalesce(inserted, false),
    'state', coalesce((SELECT to_jsonb(s) FROM public.external_monitor_state s WHERE s.id = 1), '{}'::jsonb));
END $$;

-- Retention: delivery rows past retention_days go, through the job only.
CREATE OR REPLACE FUNCTION external_monitor_purge() RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n bigint;
BEGIN
  PERFORM public.arc19_caller_check('external_monitor_purge');
  IF public.app_ctx() ->> 'via' IS DISTINCT FROM 'job'
     OR public.app_ctx_get('job_name') IS DISTINCT FROM 'external_monitor' THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'External monitoring retention runs only as its job.';
  END IF;
  DELETE FROM public.external_monitor_pings
   WHERE at < now() - make_interval(days => (public.external_monitor_cfg() ->> 'retention_days')::int);
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

DO $$
DECLARE f text; owner_role text;
BEGIN
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'sham_definer') ORDER BY (rolname = 'sham_definer') DESC LIMIT 1;
  FOREACH f IN ARRAY ARRAY['external_monitor_cfg()', 'external_monitor_settings_json()',
    'admin_set_external_monitor_settings(jsonb,text)', 'external_monitor_cfg_for_job()',
    'external_monitor_test_audit()',
    'external_monitor_record(text,boolean,integer,text,integer,integer,text,integer,text,boolean,text)',
    'external_monitor_purge()'] LOOP
    IF owner_role IS NOT NULL THEN EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, owner_role); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
  IF owner_role IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.external_monitor_state OWNER TO %I', owner_role);
    EXECUTE format('ALTER TABLE public.external_monitor_pings OWNER TO %I', owner_role);
  END IF;
END $$;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
     AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.external_monitor_state, public.external_monitor_pings FROM sham_app, sham_app;
  END IF;
END $$;

-- The central settings registry declaration and the data-reset KEEP
-- classification live in guard migration 999661: this 1xxxx number replays
-- before 9639 creates settings_registry (and before 9113 classifies
-- client_error_alerts) in lexicographic order on a fresh install, so the
-- declaration cannot live here (the 9983/9987/9992 guard pattern).

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_monitoring_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'observability.external_monitoring', 'enabled_by_default', false,
    'fields', jsonb_build_array('enabled','heartbeat_interval_minutes','failure_threshold','alert_cooldown_minutes','escalation_after_minutes','escalation_repeat_minutes','escalation_max_repeats','retention_days','timeout_ms','alert_on_recovery','include_health_words')),
  'Shipped external independent monitoring, off by default, sealed URLs (migration 12621, ARCH46-21).');
