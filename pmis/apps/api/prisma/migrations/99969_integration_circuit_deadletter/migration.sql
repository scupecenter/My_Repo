-- 99969_integration_circuit_deadletter (architecture audit item 45, 2026-12-21):
-- circuit breaker per integration + automated dead-letter + visible OAuth
-- refresh-token expiry. Nothing parallel: the breaker state is ONE table
-- keyed by the integration (erp:<link id>, outbound:<destination id>,
-- channel:<channel>, intfw:<connection key>), the dead-letter automation
-- rides the existing queues (automation_event_outbox 4297/4298,
-- integration_deliveries 9574/9576, outbound_deliveries 612/4038) and the
-- refresh state rides intfw_connections (9991).
--   * CIRCUIT BREAKER: closed -> open after `failure_threshold` consecutive
--     failures, open for `open_seconds` (calls fail fast, the claimed
--     delivery is deferred without burning an attempt), then half-open:
--     at most `half_open_probes` probe calls; `success_threshold` probe
--     successes close it, one probe failure re-opens it. Settings are per
--     integration: ERP link `circuit` policy, Connect connection
--     config.circuit_breaker, and integrations.global.circuit for outbound
--     destinations/channels. Defaults: enabled, threshold 5, open 60s,
--     probes 1, successes 1, alert on. Every open/close transition is
--     audited and alerts System Admins through the central notifications
--     unit (notify_emit, kind alert_rule, deduped per title per hour).
--   * DEAD-LETTER AUTOMATED: a dead row is stamped dead_at and alerted;
--     after the configured delay it is re-queued automatically up to the
--     configured replay cap, every automatic requeue audited + alerted.
--     Event bus: automation.orchestration outbox_dead_letter_auto (OFF by
--     default, the bus activation lock), delay minutes and max replays.
--     ERP deliveries: the link dlq policy (9576) now measures from dead_at
--     and audits/alerts; new links default to interval requeue.
--     Outbound deliveries: integrations.global.dead_letter (enabled,
--     delay_minutes, max_replays), swept by the claim doors' caller tick
--     through outbound_deadletter_auto().
--   * REFRESH TOKEN VISIBLE: intfw_connections gains oauth_refresh_status
--     (unknown/ok/expired/failed), oauth_refresh_expires_at (when the
--     provider states it), oauth_refresh_failed_at and
--     oauth_refresh_error. A failed refresh is recorded, audited, evented
--     and alerted — never silent — and the connection list shows it.
-- Mirror: apps/api/prisma/migrations/99969_integration_circuit_deadletter/migration.sql
-- (byte-identical). Additive, SAFE TO REPEAT.

-- ------------------------------------------------------------------ breaker
CREATE TABLE IF NOT EXISTS public.integration_circuit_breakers (
  circuit_key text PRIMARY KEY CHECK (char_length(btrim(circuit_key)) BETWEEN 3 AND 200),
  state text NOT NULL DEFAULT 'closed' CHECK (state IN ('closed', 'open', 'half_open')),
  consecutive_failures integer NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  half_open_probes integer NOT NULL DEFAULT 0 CHECK (half_open_probes >= 0),
  half_open_successes integer NOT NULL DEFAULT 0 CHECK (half_open_successes >= 0),
  opened_at timestamptz,
  last_failure_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  total_opened integer NOT NULL DEFAULT 0 CHECK (total_opened >= 0),
  updated_at timestamptz NOT NULL DEFAULT now()
);
DO $$
BEGIN
  EXECUTE 'DROP TRIGGER IF EXISTS b_integration_circuit_breakers_guarded ON public.integration_circuit_breakers';
  EXECUTE 'CREATE TRIGGER b_integration_circuit_breakers_guarded BEFORE INSERT OR UPDATE OR DELETE '
    || 'ON public.integration_circuit_breakers FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()';
  EXECUTE 'REVOKE ALL ON public.integration_circuit_breakers FROM PUBLIC';
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_circuit_breakers TO pmis_definer';
  EXECUTE 'GRANT SELECT, UPDATE ON public.integration_circuit_breakers TO pmis_reset_owner';
  EXECUTE 'ALTER TABLE public.integration_circuit_breakers ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE public.integration_circuit_breakers FORCE ROW LEVEL SECURITY';
  EXECUTE 'DROP POLICY IF EXISTS rls_definer ON public.integration_circuit_breakers';
  EXECUTE 'CREATE POLICY rls_definer ON public.integration_circuit_breakers '
    || 'TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.integration_circuit_breakers FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app')));
  END IF;
END $$;

-- Per-integration circuit settings, resolved with safe defaults and ranges.
CREATE OR REPLACE FUNCTION public.integration_circuit_cfg(p_cfg jsonb) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'enabled', coalesce((p_cfg ->> 'enabled')::boolean, true),
    'failure_threshold', least(greatest(coalesce((p_cfg ->> 'failure_threshold')::int, 5), 1), 100),
    'open_seconds', least(greatest(coalesce((p_cfg ->> 'open_seconds')::int, 60), 5), 86400),
    'half_open_probes', least(greatest(coalesce((p_cfg ->> 'half_open_probes')::int, 1), 1), 10),
    'success_threshold', least(greatest(coalesce((p_cfg ->> 'success_threshold')::int, 1), 1), 10),
    'alert', coalesce((p_cfg ->> 'alert')::boolean, true))
$$;

-- Alert System Admins through the central notifications unit (deduped).
CREATE OR REPLACE FUNCTION public.integration_resilience_alert(p_title text, p_body text, p_link text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rcpts uuid[];
BEGIN
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  RETURN public.notify_emit(rcpts, 'alert_rule', left(p_title, 300), left(p_body, 1000),
    coalesce(p_link, '/settings/integrations'), NULL, NULL, 'integration',
    'title_window', interval '1 hour');
END $$;

-- May this integration be called now? Open and not yet due: fail fast with
-- the retry-after. Open and due: move to half-open and admit one probe
-- batch. Half-open: admit while probes remain. Disabled: always allowed.
CREATE OR REPLACE FUNCTION public.integration_circuit_allow(p_key text, p_cfg jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.integration_circuit_cfg(p_cfg); b public.integration_circuit_breakers%ROWTYPE;
  retry_after int;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('integration_send', 'outbound_send', 'ext_verify', 'erp_sync', 'external_monitor')
     AND NOT public.app_actor_is_admin('admin.settings', 'edit')
     AND NOT public.app_actor_is_admin('admin.integrations', 'edit') THEN
    RAISE EXCEPTION 'permission denied: circuit doors run only as a signed send job or an integrations admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('allowed', true, 'state', 'disabled', 'retry_after_seconds', 0);
  END IF;
  INSERT INTO public.integration_circuit_breakers (circuit_key) VALUES (p_key)
  ON CONFLICT (circuit_key) DO NOTHING;
  SELECT * INTO b FROM public.integration_circuit_breakers WHERE circuit_key = p_key FOR UPDATE;
  IF b.state = 'closed' THEN
    RETURN jsonb_build_object('allowed', true, 'state', 'closed', 'retry_after_seconds', 0);
  ELSIF b.state = 'open' THEN
    retry_after := ceil(extract(epoch FROM (b.opened_at + make_interval(secs => (cfg ->> 'open_seconds')::int) - now())))::int;
    IF retry_after > 0 THEN
      RETURN jsonb_build_object('allowed', false, 'state', 'open', 'retry_after_seconds', retry_after);
    END IF;
    UPDATE public.integration_circuit_breakers
       SET state = 'half_open', half_open_probes = 1, half_open_successes = 0, updated_at = now()
     WHERE circuit_key = p_key;
    RETURN jsonb_build_object('allowed', true, 'state', 'half_open', 'retry_after_seconds', 0);
  ELSE
    IF b.half_open_probes >= (cfg ->> 'half_open_probes')::int THEN
      RETURN jsonb_build_object('allowed', false, 'state', 'half_open',
        'retry_after_seconds', (cfg ->> 'open_seconds')::int);
    END IF;
    UPDATE public.integration_circuit_breakers
       SET half_open_probes = half_open_probes + 1, updated_at = now()
     WHERE circuit_key = p_key;
    RETURN jsonb_build_object('allowed', true, 'state', 'half_open', 'retry_after_seconds', 0);
  END IF;
END $$;

-- Record one call outcome. Failure at/over the threshold opens (audited +
-- alerted once per transition); probe success at the success threshold
-- closes (audited + alerted); any closed-state success resets the streak.
CREATE OR REPLACE FUNCTION public.integration_circuit_record(p_key text, p_cfg jsonb, p_ok boolean, p_error text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.integration_circuit_cfg(p_cfg); b public.integration_circuit_breakers%ROWTYPE;
  was text; now_state text;
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('integration_send', 'outbound_send', 'ext_verify', 'erp_sync', 'external_monitor')
     AND NOT public.app_actor_is_admin('admin.settings', 'edit')
     AND NOT public.app_actor_is_admin('admin.integrations', 'edit') THEN
    RAISE EXCEPTION 'permission denied: circuit doors run only as a signed send job or an integrations admin' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('state', 'disabled');
  END IF;
  INSERT INTO public.integration_circuit_breakers (circuit_key) VALUES (p_key)
  ON CONFLICT (circuit_key) DO NOTHING;
  SELECT * INTO b FROM public.integration_circuit_breakers WHERE circuit_key = p_key FOR UPDATE;
  was := b.state;
  IF p_ok THEN
    IF b.state = 'half_open' AND b.half_open_successes + 1 < (cfg ->> 'success_threshold')::int THEN
      UPDATE public.integration_circuit_breakers
         SET half_open_successes = half_open_successes + 1, last_success_at = now(), updated_at = now()
       WHERE circuit_key = p_key;
      RETURN jsonb_build_object('state', 'half_open');
    END IF;
    UPDATE public.integration_circuit_breakers
       SET state = 'closed', consecutive_failures = 0, half_open_probes = 0, half_open_successes = 0,
           opened_at = NULL, last_success_at = now(), last_error = NULL, updated_at = now()
     WHERE circuit_key = p_key;
    now_state := 'closed';
  ELSE
    IF b.state = 'half_open' OR b.consecutive_failures + 1 >= (cfg ->> 'failure_threshold')::int THEN
      UPDATE public.integration_circuit_breakers
         SET state = 'open', consecutive_failures = consecutive_failures + 1,
             half_open_probes = 0, half_open_successes = 0, opened_at = now(),
             last_failure_at = now(), last_error = left(p_error, 500),
             total_opened = total_opened + CASE WHEN was = 'open' THEN 0 ELSE 1 END,
             updated_at = now()
       WHERE circuit_key = p_key;
      now_state := 'open';
    ELSE
      UPDATE public.integration_circuit_breakers
         SET consecutive_failures = consecutive_failures + 1, last_failure_at = now(),
             last_error = left(p_error, 500), updated_at = now()
       WHERE circuit_key = p_key;
      now_state := b.state;
    END IF;
  END IF;
  IF now_state <> was AND now_state IN ('open', 'closed') THEN
    PERFORM public.ext_audit(
      CASE WHEN now_state = 'open' THEN 'integration_circuit_opened' ELSE 'integration_circuit_closed' END,
      'integration_circuit', p_key,
      jsonb_build_object('state', was, 'consecutive_failures', b.consecutive_failures),
      jsonb_build_object('state', now_state, 'error', left(p_error, 500), 'cfg', cfg),
      'circuit breaker ' || now_state);
    IF (cfg ->> 'alert')::boolean THEN
      PERFORM public.integration_resilience_alert(
        'Integration circuit ' || now_state || ': ' || p_key,
        CASE WHEN now_state = 'open'
          THEN 'Calls fail fast for ' || (cfg ->> 'open_seconds') || 's after '
            || (cfg ->> 'failure_threshold') || ' consecutive failures. Last error: '
            || coalesce(left(p_error, 300), 'unknown')
          ELSE 'The integration recovered; calls flow again.' END,
        '/settings/integrations');
    END IF;
  END IF;
  RETURN jsonb_build_object('state', now_state);
END $$;

-- Breaker board for the settings screens (admin read): every key + state.
CREATE OR REPLACE FUNCTION public.integration_circuits_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object('circuits', coalesce((SELECT jsonb_agg(jsonb_build_object(
      'key', c.circuit_key, 'state', c.state, 'consecutive_failures', c.consecutive_failures,
      'opened_at', c.opened_at, 'last_failure_at', c.last_failure_at, 'last_success_at', c.last_success_at,
      'last_error', c.last_error, 'total_opened', c.total_opened) ORDER BY c.circuit_key)
    FROM public.integration_circuit_breakers c), '[]'::jsonb));
END $$;

-- Manual reset (admin, reason, audited): close one breaker now.
CREATE OR REPLACE FUNCTION public.admin_integration_circuit_reset(p_key text, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b public.integration_circuit_breakers%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO b FROM public.integration_circuit_breakers WHERE circuit_key = p_key FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.integration_circuit_breakers
     SET state = 'closed', consecutive_failures = 0, half_open_probes = 0, half_open_successes = 0,
         opened_at = NULL, updated_at = now()
   WHERE circuit_key = p_key;
  PERFORM public.ext_audit('integration_circuit_reset', 'integration_circuit', p_key,
    jsonb_build_object('state', b.state), jsonb_build_object('state', 'closed'), btrim(p_reason));
  RETURN jsonb_build_object('key', p_key, 'state', 'closed');
END $$;

-- A claimed delivery whose breaker is open is deferred, not attempted:
-- the claim's attempt increment is returned and the row waits out the
-- open window. kind: erp | outbound.
CREATE OR REPLACE FUNCTION public.integration_circuit_defer(p_kind text, p_id uuid, p_retry_after int) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE wait_s int := least(greatest(coalesce(p_retry_after, 60), 5), 86400);
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_send'
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION 'permission denied: circuit defer runs only as a signed send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_kind = 'erp' THEN
    UPDATE public.integration_deliveries
       SET attempts = greatest(attempts - 1, 0), next_attempt_at = now() + make_interval(secs => wait_s),
           last_error = 'circuit_open'
     WHERE id = p_id AND status = 'queued';
  ELSIF p_kind = 'outbound' THEN
    UPDATE public.outbound_deliveries
       SET attempts = greatest(attempts - 1, 0), next_attempt_at = now() + make_interval(secs => wait_s),
           last_error = 'circuit_open'
     WHERE id = p_id AND status = 'queued';
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/kind', 'code', 'invalid', 'message', 'erp or outbound.'))));
  END IF;
  RETURN jsonb_build_object('deferred', FOUND, 'retry_after_seconds', wait_s);
END $$;

-- ------------------------------------------------------- per-link settings
ALTER TABLE public.integration_links
  ADD COLUMN IF NOT EXISTS circuit jsonb NOT NULL DEFAULT '{}'::jsonb;
-- New links requeue dead letters automatically by default (9576 policy).
ALTER TABLE public.integration_links
  ALTER COLUMN dlq SET DEFAULT '{"requeue": "interval", "interval_hours": 24, "cap": 3}'::jsonb;

CREATE OR REPLACE FUNCTION public.integration_link_policies_json(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view') OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.integration_links l WHERE l.id = p_link) THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN (SELECT jsonb_build_object('id', l.id, 'schedule', l.schedule, 'dlq', l.dlq,
      'circuit', public.integration_circuit_cfg(l.circuit),
      'breaker', (SELECT jsonb_build_object('state', c.state, 'consecutive_failures', c.consecutive_failures,
          'opened_at', c.opened_at, 'last_error', c.last_error, 'total_opened', c.total_opened)
        FROM public.integration_circuit_breakers c WHERE c.circuit_key = 'erp:' || l.id::text),
      'idempotency_required', l.idempotency_required, 'provenance_enabled', l.provenance_enabled,
      'conflict_policy', l.conflict_policy, 'mask_list', l.mask_list, 'mask_mode', l.mask_mode, 'silenced_until', l.silenced_until,
      'version', l.row_version)
    FROM public.integration_links l WHERE l.id = p_link);
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_integration_link_policies(p_link uuid, p jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur public.integration_links%ROWTYPE;
BEGIN
  IF a IS NULL OR NOT (public.app_actor_is_admin('admin.integrations', 'edit') OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p ? 'conflict_policy' AND coalesce(p ->> 'conflict_policy', 'queue') NOT IN ('queue', 'erp_wins', 'system_wins', 'newest_wins') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/conflict_policy', 'code', 'invalid', 'message', 'queue, erp_wins, system_wins or newest_wins.'))));
  END IF;
  IF p ? 'mask_mode' AND coalesce(p ->> 'mask_mode', 'drop') NOT IN ('drop', 'hash') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/mask_mode', 'code', 'invalid', 'message', 'drop or hash.'))));
  END IF;
  IF p ? 'circuit' AND jsonb_typeof(coalesce(p -> 'circuit', '{}'::jsonb)) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/circuit', 'code', 'invalid', 'message', 'An object of circuit settings.'))));
  END IF;
  SELECT * INTO cur FROM public.integration_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF cur.archived_at IS NOT NULL THEN PERFORM public.wf_err('conflict'); END IF;
  IF p_version IS NULL OR p_version <> cur.row_version THEN PERFORM public.wf_err('conflict'); END IF;
  UPDATE public.integration_links SET
    schedule = CASE WHEN p ? 'schedule' THEN coalesce(p -> 'schedule', '{}'::jsonb) ELSE schedule END,
    dlq = CASE WHEN p ? 'dlq' THEN coalesce(p -> 'dlq', dlq) ELSE dlq END,
    circuit = CASE WHEN p ? 'circuit' THEN public.integration_circuit_cfg(p -> 'circuit') ELSE circuit END,
    idempotency_required = coalesce((p ->> 'idempotency_required')::boolean, idempotency_required),
    provenance_enabled = coalesce((p ->> 'provenance_enabled')::boolean, provenance_enabled),
    conflict_policy = coalesce(p ->> 'conflict_policy', conflict_policy),
    mask_list = coalesce(p -> 'mask_list', mask_list), mask_mode = coalesce(p ->> 'mask_mode', mask_mode),
    row_version = row_version + 1, updated_at = now()
  WHERE id = p_link;
  PERFORM public.ext_audit('integration_link_policies_saved', 'integration_link', p_link::text, to_jsonb(cur),
    to_jsonb((SELECT l FROM public.integration_links l WHERE l.id = p_link)), btrim(p_reason));
  RETURN jsonb_build_object('id', p_link, 'row_version', cur.row_version + 1);
END $$;

-- The worker reads one link's circuit settings (signed send job only).
CREATE OR REPLACE FUNCTION public.integration_link_circuit_cfg(p_link uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_send' THEN
    RAISE EXCEPTION 'permission denied: integration_link_circuit_cfg runs only as the signed integration_send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN coalesce((SELECT public.integration_circuit_cfg(l.circuit) FROM public.integration_links l WHERE l.id = p_link),
    public.integration_circuit_cfg('{}'::jsonb));
END $$;

-- ------------------------------------------- dead-letter: ERP deliveries
ALTER TABLE public.integration_deliveries ADD COLUMN IF NOT EXISTS dead_at timestamptz;
UPDATE public.integration_deliveries SET dead_at = created_at WHERE status = 'dead' AND dead_at IS NULL;

-- Mark (9574) + dead_at stamp + dead alert. Same signature and contract.
CREATE OR REPLACE FUNCTION public.integration_outbound_mark(p_id uuid, p_ok boolean, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v public.integration_deliveries%ROWTYPE; r jsonb; maxa int; base int; expo boolean; jit boolean; delay int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_send' THEN
    RAISE EXCEPTION 'permission denied: integration_outbound_mark runs only as the signed integration_send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO v FROM public.integration_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_ok THEN
    UPDATE public.integration_deliveries SET status = 'sent', sent_at = now(), dead_at = NULL, last_status = p_http, last_error = NULL WHERE id = p_id;
    RETURN;
  END IF;
  SELECT l.retry INTO r FROM public.integration_links l WHERE l.id = v.link_id;
  maxa := coalesce((r ->> 'max_attempts')::int, 3); base := coalesce((r ->> 'base_seconds')::int, 60);
  expo := coalesce(r ->> 'backoff', 'fixed') = 'exponential'; jit := coalesce((r ->> 'jitter')::boolean, true);
  IF v.attempts >= maxa THEN
    UPDATE public.integration_deliveries SET status = 'dead', dead_at = now(), last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
    PERFORM public.ext_audit('integration_delivery_dead', 'integration_delivery', p_id::text, NULL,
      jsonb_build_object('link_id', v.link_id, 'attempts', v.attempts, 'error', left(p_error, 300)), 'dead letter');
    PERFORM public.integration_resilience_alert('Integration delivery dead-lettered',
      'Delivery ' || p_id::text || ' exhausted ' || v.attempts || ' attempts: ' || coalesce(left(p_error, 300), 'unknown')
        || '. Automatic requeue follows the link dead-letter policy.', '/settings/integrations');
  ELSE
    delay := CASE WHEN expo THEN base * (2 ^ greatest(v.attempts - 1, 0))::int ELSE base END;
    IF jit THEN delay := delay + floor(random() * greatest(base, 1))::int; END IF;
    UPDATE public.integration_deliveries SET next_attempt_at = now() + make_interval(secs => least(delay, 86400)),
      last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
  END IF;
END $$;

-- Auto-requeue (9576) measured from dead_at, audited + alerted per row.
CREATE OR REPLACE FUNCTION public.integration_dlq_requeue_due() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE l record; d record; n int := 0; hrs int; cap int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'integration_tick' THEN
    RAISE EXCEPTION 'permission denied: integration_dlq_requeue_due runs only as the signed integration_tick job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR l IN SELECT * FROM public.integration_links WHERE enabled AND archived_at IS NULL
      AND coalesce(dlq ->> 'requeue', 'never') <> 'never' LOOP
    hrs := greatest(coalesce((l.dlq ->> 'interval_hours')::int, 24), 1);
    cap := greatest(coalesce((l.dlq ->> 'cap')::int, 3), 0);
    FOR d IN
      SELECT v.id FROM public.integration_deliveries v
      WHERE v.link_id = l.id AND v.status = 'dead' AND v.requeues < cap
        AND coalesce(v.dead_at, v.created_at) < now() - make_interval(hours => hrs)
      ORDER BY coalesce(v.dead_at, v.created_at) LIMIT 100 FOR UPDATE SKIP LOCKED
    LOOP
      UPDATE public.integration_deliveries
         SET status = 'queued', attempts = 0, requeues = requeues + 1,
             next_attempt_at = now(), last_error = NULL, dead_at = NULL
       WHERE id = d.id;
      PERFORM public.ext_audit('integration_delivery_auto_requeued', 'integration_delivery', d.id::text, NULL,
        jsonb_build_object('link_id', l.id, 'interval_hours', hrs, 'cap', cap), 'automatic dead-letter requeue');
      n := n + 1;
    END LOOP;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.integration_resilience_alert('Integration dead letters auto-requeued',
      n || ' dead deliverie(s) were re-queued automatically under their link policies.', '/settings/integrations');
  END IF;
  RETURN n;
END $$;

-- ---------------------------------------- dead-letter: outbound deliveries
ALTER TABLE public.outbound_deliveries
  ADD COLUMN IF NOT EXISTS dead_at timestamptz,
  ADD COLUMN IF NOT EXISTS requeues integer NOT NULL DEFAULT 0;
UPDATE public.outbound_deliveries SET dead_at = created_at WHERE status = 'dead' AND dead_at IS NULL;

-- Automatic requeue sweep, called by the outbound worker tick. Settings:
-- integrations.global.dead_letter {enabled, delay_minutes, max_replays}.
CREATE OR REPLACE FUNCTION public.outbound_deadletter_auto() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := coalesce((SELECT value -> 'dead_letter' FROM public.settings WHERE key = 'integrations.global'), '{}'::jsonb);
  d record; n int := 0; delay_min int; cap int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION 'permission denied: outbound_deadletter_auto runs only as the signed outbound_send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg ->> 'enabled')::boolean, true) THEN RETURN 0; END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN 0; END IF;
  delay_min := least(greatest(coalesce((cfg ->> 'delay_minutes')::int, 60), 1), 10080);
  cap := least(greatest(coalesce((cfg ->> 'max_replays')::int, 3), 0), 10);
  FOR d IN
    SELECT v.id, v.destination_id, v.channel FROM public.outbound_deliveries v
    WHERE v.status = 'dead' AND v.requeues < cap
      AND coalesce(v.dead_at, v.created_at) < now() - make_interval(mins => delay_min)
    ORDER BY coalesce(v.dead_at, v.created_at) LIMIT 100 FOR UPDATE SKIP LOCKED
  LOOP
    UPDATE public.outbound_deliveries
       SET status = 'queued', attempts = 0, requeues = requeues + 1,
           next_attempt_at = now(), last_error = NULL, dead_at = NULL
     WHERE id = d.id;
    PERFORM public.ext_audit('outbound_delivery_auto_requeued', 'outbound_delivery', d.id::text, NULL,
      jsonb_build_object('destination_id', d.destination_id, 'channel', d.channel,
        'delay_minutes', delay_min, 'max_replays', cap), 'automatic dead-letter requeue');
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    PERFORM public.integration_resilience_alert('Outbound dead letters auto-requeued',
      n || ' dead deliverie(s) were re-queued automatically.', '/settings/integrations');
  END IF;
  RETURN n;
END $$;

-- Outbound mark (612) + dead_at stamp + dead alert. Same contract.
CREATE OR REPLACE FUNCTION outbound_mark(p_id uuid, p_ok boolean, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a int;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION 'permission denied: outbound_mark runs only as the signed outbound_send job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT attempts INTO a FROM public.outbound_deliveries WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  IF p_ok THEN
    UPDATE public.outbound_deliveries SET status = 'sent', sent_at = now(), dead_at = NULL, last_status = p_http, last_error = NULL WHERE id = p_id;
  ELSIF a >= 3 THEN
    UPDATE public.outbound_deliveries SET status = 'dead', dead_at = now(), last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
    PERFORM public.ext_audit('outbound_delivery_dead', 'outbound_delivery', p_id::text, NULL,
      jsonb_build_object('attempts', a, 'error', left(p_error, 300)), 'dead letter');
    PERFORM public.integration_resilience_alert('Outbound delivery dead-lettered',
      'Delivery ' || p_id::text || ' exhausted its attempts: ' || coalesce(left(p_error, 300), 'unknown')
        || '. Automatic requeue follows the dead-letter settings.', '/settings/integrations');
  ELSE
    UPDATE public.outbound_deliveries SET last_status = p_http, last_error = left(p_error, 300),
      next_attempt_at = now() + (CASE a WHEN 1 THEN interval '1 minute' ELSE interval '5 minutes' END) WHERE id = p_id;
  END IF;
END $$;

-- Channel mark (4038) + dead_at stamp. Same contract and escalation.
CREATE OR REPLACE FUNCTION outbound_mark_channel(p_id uuid, p_ok boolean, p_retry boolean, p_provider_id text, p_http integer, p_error text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a integer; ch text; m integer; bo integer[];
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'outbound_send' THEN
    RAISE EXCEPTION '%: only the outbound_send job may call it', 'outbound_worker' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT l.attempts, l.channel INTO a, ch FROM public.outbound_deliveries l WHERE l.id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  SELECT c.max_attempts, c.backoff_minutes INTO m, bo FROM public.outbound_channels c WHERE c.channel = ch;
  m := coalesce(m, 3);
  IF p_ok THEN
    UPDATE public.outbound_deliveries SET status = 'sent', sent_at = now(), dead_at = NULL, last_status = p_http, last_error = NULL, provider_message_id = left(p_provider_id, 200) WHERE id = p_id;
  ELSIF NOT coalesce(p_retry, false) OR a >= m THEN
    UPDATE public.outbound_deliveries SET status = 'dead', dead_at = now(), last_status = p_http, last_error = left(p_error, 300) WHERE id = p_id;
    PERFORM public.outbound_channel_failure_escalate(p_id, ch, p_error);
  ELSE
    UPDATE public.outbound_deliveries SET last_status = p_http, last_error = left(p_error, 300),
      next_attempt_at = now() + make_interval(mins => coalesce(bo[least(a, cardinality(bo))], 5)) WHERE id = p_id;
  END IF;
END $$;

-- ------------------------------------------ dead-letter: automation bus
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS dead_at timestamptz,
  ADD COLUMN IF NOT EXISTS replays integer NOT NULL DEFAULT 0 CHECK (replays >= 0);
UPDATE public.automation_event_outbox SET dead_at = processed_at
 WHERE status = 'dead' AND dead_at IS NULL;

-- Orchestration settings door (4297) + dead-letter automation keys.
CREATE OR REPLACE FUNCTION admin_set_automation_orchestration_settings(p_cfg jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE before jsonb; after jsonb; k text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  IF NOT public.app_user_is_system_admin(public.app_actor()) THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the orchestration settings.')); END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_cfg IS NULL OR jsonb_typeof(p_cfg) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'invalid', 'message', 'Orchestration settings is an object.'))));
  END IF;
  FOREACH k IN ARRAY ARRAY['enabled','assign','transition','create','fill','comment','escalate','email','webhook','event_intake','outbox'] LOOP
    IF jsonb_typeof(p_cfg -> k) IS DISTINCT FROM 'boolean' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/' || k, 'code', 'invalid', 'message', k || ' is true or false.'))));
    END IF;
  END LOOP;
  IF (p_cfg -> 'outbox_dead_letter_auto') IS NOT NULL AND jsonb_typeof(p_cfg -> 'outbox_dead_letter_auto') IS DISTINCT FROM 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/outbox_dead_letter_auto', 'code', 'invalid', 'message', 'outbox_dead_letter_auto is true or false.'))));
  END IF;
  IF (p_cfg ->> 'outbox_max_attempts') IS NOT NULL AND ((p_cfg ->> 'outbox_max_attempts')::numeric < 1 OR (p_cfg ->> 'outbox_max_attempts')::numeric > 20) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/outbox_max_attempts', 'code', 'invalid', 'message', '1 to 20 attempts.'))));
  END IF;
  IF (p_cfg ->> 'outbox_retry_minutes') IS NOT NULL AND ((p_cfg ->> 'outbox_retry_minutes')::numeric < 1 OR (p_cfg ->> 'outbox_retry_minutes')::numeric > 1440) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/outbox_retry_minutes', 'code', 'invalid', 'message', '1 to 1440 minutes.'))));
  END IF;
  IF (p_cfg ->> 'outbox_batch') IS NOT NULL AND ((p_cfg ->> 'outbox_batch')::numeric < 1 OR (p_cfg ->> 'outbox_batch')::numeric > 500) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/outbox_batch', 'code', 'invalid', 'message', '1 to 500 rows per drain.'))));
  END IF;
  IF (p_cfg ->> 'outbox_dead_letter_delay_minutes') IS NOT NULL AND ((p_cfg ->> 'outbox_dead_letter_delay_minutes')::numeric < 1 OR (p_cfg ->> 'outbox_dead_letter_delay_minutes')::numeric > 10080) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/outbox_dead_letter_delay_minutes', 'code', 'invalid', 'message', '1 to 10080 minutes.'))));
  END IF;
  IF (p_cfg ->> 'outbox_dead_letter_max_replays') IS NOT NULL AND ((p_cfg ->> 'outbox_dead_letter_max_replays')::numeric < 0 OR (p_cfg ->> 'outbox_dead_letter_max_replays')::numeric > 10) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/outbox_dead_letter_max_replays', 'code', 'invalid', 'message', '0 to 10 replays.'))));
  END IF;
  IF p_cfg - 'enabled' - 'assign' - 'transition' - 'create' - 'fill' - 'comment' - 'escalate' - 'email' - 'webhook' - 'event_intake' - 'outbox' - 'outbox_max_attempts' - 'outbox_retry_minutes' - 'outbox_batch' - 'outbox_dead_letter_auto' - 'outbox_dead_letter_delay_minutes' - 'outbox_dead_letter_max_replays' <> '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(jsonb_build_object('path', '/', 'code', 'unknown_key', 'message', 'Unknown orchestration setting.'))));
  END IF;
  SELECT value INTO before FROM public.settings WHERE key = 'automation.orchestration' FOR UPDATE;
  after := '{"outbox": false, "outbox_max_attempts": 5, "outbox_retry_minutes": 15, "outbox_batch": 100, "outbox_dead_letter_auto": false, "outbox_dead_letter_delay_minutes": 60, "outbox_dead_letter_max_replays": 3}'::jsonb || p_cfg
    || jsonb_build_object('version', coalesce((before ->> 'version')::int, 0) + 1);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('automation.orchestration', after, 'Orchestration engine: master and per-type switches for automation flow actions and event intake. All OFF by default.', now())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
  PERFORM public.ext_audit('automation_orchestration_settings_update', 'setting', 'automation.orchestration', before, after, btrim(p_reason));
  RETURN after;
END $$;

-- Drain (4298) + automated dead-letter: due dead rows re-queue first
-- (audited + alerted, replay-capped), a newly dead row is stamped and
-- alerted. Same order, dedupe, disable and return contract, plus
-- auto_replayed.
CREATE OR REPLACE FUNCTION automation_outbox_drain(p_limit integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb; lim int; max_att int; retry_min int;
  o public.automation_event_outbox; res jsonb; d record;
  seen int := 0; done_n int := 0; retry_n int := 0; dead_n int := 0; blocked_n int := 0; auto_n int := 0;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_flows'
     AND public.app_ctx_get('job_name') IS DISTINCT FROM 'automation_event_bus'
     AND coalesce(current_setting('app.automation_emit', true), '') <> '1'
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    RAISE EXCEPTION '%: the automation job, the event intake or a System Admin required', 'automation_outbox_drain' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.automation_orchestration_enabled('event_intake')
     OR NOT public.automation_orchestration_enabled('outbox') THEN
    RETURN jsonb_build_object('status', 'off', 'seen', 0, 'done', 0, 'retry', 0, 'dead', 0, 'blocked', 0, 'auto_replayed', 0);
  END IF;
  SELECT value INTO cfg FROM public.settings WHERE key = 'automation.orchestration';
  lim := least(greatest(coalesce(p_limit, (cfg ->> 'outbox_batch')::int, 100), 1), 500);
  max_att := least(greatest(coalesce((cfg ->> 'outbox_max_attempts')::int, 5), 1), 20);
  retry_min := least(greatest(coalesce((cfg ->> 'outbox_retry_minutes')::int, 15), 1), 1440);
  IF coalesce((cfg ->> 'outbox_dead_letter_auto')::boolean, false) THEN
    FOR d IN
      SELECT x.id, x.seq, x.source, x.event FROM public.automation_event_outbox x
      WHERE x.status = 'dead'
        AND x.replays < least(greatest(coalesce((cfg ->> 'outbox_dead_letter_max_replays')::int, 3), 0), 10)
        AND coalesce(x.dead_at, x.processed_at, x.created_at)
            < now() - make_interval(mins => least(greatest(coalesce((cfg ->> 'outbox_dead_letter_delay_minutes')::int, 60), 1), 10080))
      ORDER BY x.seq LIMIT 100 FOR UPDATE SKIP LOCKED
    LOOP
      UPDATE public.automation_event_outbox
         SET status = 'pending', attempts = 0, replays = replays + 1, available_at = now(),
             processed_at = NULL, dead_at = NULL, updated_at = now()
       WHERE id = d.id;
      PERFORM public.ext_audit('automation_event_auto_replay', 'automation_event', d.seq::text, NULL,
        jsonb_build_object('seq', d.seq, 'source', d.source, 'event', d.event),
        'automatic dead-letter replay');
      auto_n := auto_n + 1;
    END LOOP;
    IF auto_n > 0 THEN
      PERFORM public.integration_resilience_alert('Automation dead letters auto-replayed',
        auto_n || ' dead event(s) were re-queued automatically.', '/settings/automation');
    END IF;
  END IF;
  LOOP
    EXIT WHEN seen >= lim;
    SELECT x.* INTO o FROM public.automation_event_outbox x
     WHERE x.status = 'pending' AND x.available_at <= now()
       AND NOT EXISTS (SELECT 1 FROM public.automation_event_outbox e
                        WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq)
     ORDER BY x.seq LIMIT 1 FOR UPDATE SKIP LOCKED;
    EXIT WHEN NOT FOUND;
    seen := seen + 1;
    res := public.automation_emit_dispatch(o.source, o.event, o.subject, o.dedupe_key);
    IF coalesce(jsonb_array_length(res -> 'errors'), 0) = 0 THEN
      UPDATE public.automation_event_outbox SET status = 'done', attempts = attempts + 1,
        result = res, last_error = NULL, dead_at = NULL, processed_at = now(), updated_at = now() WHERE id = o.id;
      done_n := done_n + 1;
    ELSIF o.attempts + 1 >= max_att THEN
      UPDATE public.automation_event_outbox SET status = 'dead', attempts = attempts + 1,
        result = res, last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        dead_at = now(), processed_at = now(), updated_at = now() WHERE id = o.id;
      PERFORM public.ext_audit('automation_event_dead', 'automation_event', o.seq::text, NULL,
        jsonb_build_object('seq', o.seq, 'source', o.source, 'event', o.event,
          'error', left(res -> 'errors' -> 0 ->> 'error', 500)), 'dead letter');
      PERFORM public.integration_resilience_alert('Automation event dead-lettered',
        'Event #' || o.seq || ' (' || o.source || '/' || o.event || ') exhausted its attempts: '
          || coalesce(left(res -> 'errors' -> 0 ->> 'error', 300), 'unknown')
          || '. Automatic replay follows the orchestration dead-letter settings.', '/settings/automation');
      dead_n := dead_n + 1;
    ELSE
      UPDATE public.automation_event_outbox SET attempts = attempts + 1, result = res,
        last_error = left(res -> 'errors' -> 0 ->> 'error', 500),
        available_at = now() + make_interval(mins => retry_min), updated_at = now() WHERE id = o.id;
      retry_n := retry_n + 1;
    END IF;
  END LOOP;
  SELECT count(*) INTO blocked_n FROM public.automation_event_outbox x
   WHERE x.status = 'pending' AND x.available_at <= now()
     AND EXISTS (SELECT 1 FROM public.automation_event_outbox e
                  WHERE e.subject_key = x.subject_key AND e.status = 'pending' AND e.seq < x.seq);
  RETURN jsonb_build_object('status', 'ok', 'seen', seen, 'done', done_n, 'retry', retry_n,
    'dead', dead_n, 'blocked', blocked_n, 'auto_replayed', auto_n);
END $$;

-- ------------------------------------- refresh token expiry, visible (9991)
ALTER TABLE public.intfw_connections
  ADD COLUMN IF NOT EXISTS oauth_refresh_status text NOT NULL DEFAULT 'unknown'
    CHECK (oauth_refresh_status IN ('unknown', 'ok', 'expired', 'failed')),
  ADD COLUMN IF NOT EXISTS oauth_refresh_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS oauth_refresh_failed_at timestamptz,
  ADD COLUMN IF NOT EXISTS oauth_refresh_error text;

CREATE OR REPLACE FUNCTION public.intfw_connection_json(c public.intfw_connections) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object(
    'id', c.id, 'key', c.key, 'provider', c.provider, 'display_name', c.display_name,
    'enabled', c.enabled, 'auth_type', c.auth_type, 'config', c.config,
    'has_secret', c.secret_enc IS NOT NULL, 'secret_key_id', c.secret_key_id,
    'secret_rotated_at', c.secret_rotated_at,
    'oauth_connected', c.oauth_access_enc IS NOT NULL,
    'oauth_expires_at', c.oauth_expires_at, 'oauth_scope', c.oauth_scope,
    'oauth_connected_at', c.oauth_connected_at,
    'oauth_refresh_status', c.oauth_refresh_status,
    'oauth_refresh_expires_at', c.oauth_refresh_expires_at,
    'oauth_refresh_failed_at', c.oauth_refresh_failed_at,
    'oauth_refresh_error', c.oauth_refresh_error,
    'circuit', (SELECT jsonb_build_object('state', b.state,
        'consecutive_failures', b.consecutive_failures, 'opened_at', b.opened_at,
        'last_error', b.last_error, 'total_opened', b.total_opened)
      FROM public.integration_circuit_breakers b WHERE b.circuit_key = 'intfw:' || c.key),
    'last_test_status', c.last_test_status, 'last_test_at', c.last_test_at,
    'last_test_detail', c.last_test_detail,
    'version', c.version, 'updated_at', c.updated_at)
$$;

-- Tokens save (9991) + refresh expiry/status. Old signature dropped.
DROP FUNCTION IF EXISTS public.intfw_oauth_tokens_save(text, text, text, timestamptz, text, text);
CREATE OR REPLACE FUNCTION public.intfw_oauth_tokens_save(p_key text, p_access_enc text,
  p_refresh_enc text, p_expires_at timestamptz, p_scope text, p_reason text,
  p_refresh_expires_at timestamptz DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    IF public.app_ctx_get('job_name') IS DISTINCT FROM 'ext_verify' THEN
      RAISE EXCEPTION 'permission denied: OAuth tokens are stored only by a signed job' USING ERRCODE = 'insufficient_privilege';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  UPDATE public.intfw_connections SET
    oauth_access_enc = p_access_enc,
    oauth_refresh_enc = COALESCE(p_refresh_enc, oauth_refresh_enc),
    oauth_expires_at = p_expires_at, oauth_scope = p_scope, oauth_connected_at = now(),
    oauth_refresh_status = CASE WHEN COALESCE(p_refresh_enc, oauth_refresh_enc) IS NOT NULL THEN 'ok' ELSE 'unknown' END,
    oauth_refresh_expires_at = COALESCE(p_refresh_expires_at, oauth_refresh_expires_at),
    oauth_refresh_failed_at = NULL, oauth_refresh_error = NULL
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('intfw_oauth_connected', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('oauth_expires_at', p_expires_at, 'oauth_scope', p_scope,
      'oauth_refresh_expires_at', cur.oauth_refresh_expires_at),
    left(COALESCE(p_reason, 'oauth connect'), 2000));
  RETURN public.intfw_connection_json(cur);
END $$;

-- A failed refresh is recorded, evented, audited and alerted — not silent.
CREATE OR REPLACE FUNCTION public.intfw_oauth_refresh_failed(p_key text, p_status text, p_error text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.intfw_connections%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_status NOT IN ('expired', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/status', 'code', 'invalid', 'message', 'expired or failed.'))));
  END IF;
  UPDATE public.intfw_connections SET
    oauth_refresh_status = p_status, oauth_refresh_failed_at = now(),
    oauth_refresh_error = left(p_error, 500)
  WHERE key = p_key RETURNING * INTO cur;
  IF cur.id IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  INSERT INTO public.intfw_events (connection_id, event_type, status, detail)
  VALUES (cur.id, 'oauth_refresh_failed', 'failed',
    jsonb_build_object('key', cur.key, 'refresh_status', p_status, 'error', left(p_error, 500)));
  PERFORM public.ext_audit('intfw_oauth_refresh_failed', 'intfw_connection', cur.key, NULL,
    jsonb_build_object('oauth_refresh_status', p_status, 'error', left(p_error, 500)),
    left(COALESCE(p_reason, 'oauth refresh'), 2000));
  PERFORM public.integration_resilience_alert(
    'OAuth refresh token ' || p_status || ': ' || cur.display_name,
    'Refreshing the access token failed (' || coalesce(left(p_error, 300), 'unknown')
      || '). Reconnect this connection in Settings > Integrations.',
    '/settings/integrations');
  RETURN public.intfw_connection_json(cur);
END $$;

-- ------------------------------------------------------------- grants/owner
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'integration_circuit_cfg(jsonb)', 'integration_resilience_alert(text,text,text)',
    'integration_circuit_allow(text,jsonb)', 'integration_circuit_record(text,jsonb,boolean,text)',
    'integration_circuits_json()', 'admin_integration_circuit_reset(text,text)',
    'integration_circuit_defer(text,uuid,integer)',
    'integration_link_policies_json(uuid)', 'admin_save_integration_link_policies(uuid,jsonb,text,integer)',
    'integration_link_circuit_cfg(uuid)',
    'integration_outbound_mark(uuid,boolean,integer,text)', 'integration_dlq_requeue_due()',
    'outbound_deadletter_auto()', 'outbound_mark(uuid,boolean,integer,text)',
    'outbound_mark_channel(uuid,boolean,boolean,text,integer,text)',
    'admin_set_automation_orchestration_settings(jsonb,text)', 'automation_outbox_drain(integer)',
    'intfw_connection_json(public.intfw_connections)',
    'intfw_oauth_tokens_save(text,text,text,timestamptz,text,text,timestamptz)',
    'intfw_oauth_refresh_failed(text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'integration_circuit_allow(text,jsonb)', 'integration_circuit_record(text,jsonb,boolean,text)',
      'integration_circuits_json()', 'admin_integration_circuit_reset(text,text)',
      'integration_circuit_defer(text,uuid,integer)',
      'integration_link_policies_json(uuid)', 'admin_save_integration_link_policies(uuid,jsonb,text,integer)',
      'integration_link_circuit_cfg(uuid)',
      'integration_outbound_mark(uuid,boolean,integer,text)', 'integration_dlq_requeue_due()',
      'outbound_deadletter_auto()', 'outbound_mark(uuid,boolean,integer,text)',
      'outbound_mark_channel(uuid,boolean,boolean,text,integer,text)',
      'admin_set_automation_orchestration_settings(jsonb,text)', 'automation_outbox_drain(integer)',
      'intfw_oauth_tokens_save(text,text,text,timestamptz,text,text,timestamptz)',
      'intfw_oauth_refresh_failed(text,text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    FOREACH f IN ARRAY ARRAY[
      'integration_circuit_allow(text,jsonb)', 'integration_circuit_record(text,jsonb,boolean,text)',
      'integration_circuits_json()', 'admin_integration_circuit_reset(text,text)',
      'integration_circuit_defer(text,uuid,integer)',
      'integration_link_policies_json(uuid)', 'admin_save_integration_link_policies(uuid,jsonb,text,integer)',
      'integration_link_circuit_cfg(uuid)',
      'integration_outbound_mark(uuid,boolean,integer,text)', 'integration_dlq_requeue_due()',
      'outbound_deadletter_auto()', 'outbound_mark(uuid,boolean,integer,text)',
      'outbound_mark_channel(uuid,boolean,boolean,text,integer,text)',
      'admin_set_automation_orchestration_settings(jsonb,text)', 'automation_outbox_drain(integer)',
      'intfw_oauth_tokens_save(text,text,text,timestamptz,text,text,timestamptz)',
      'intfw_oauth_refresh_failed(text,text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f);
    END LOOP;
  END IF;
END $$;

-- Guarded-table writers run as sham_definer: ext_guarded (4296) admits only
-- that owner, so the circuit doors and the intfw token/refresh doors are
-- owned by it (the intfw_connection_save pattern), not pmis_definer.
DO $$
DECLARE f text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_circuit_breakers TO sham_definer';
    EXECUTE 'GRANT EXECUTE ON FUNCTION integration_circuit_cfg(jsonb), integration_resilience_alert(text,text,text), integration_circuits_json(), intfw_connection_json(public.intfw_connections) TO sham_definer';
    FOREACH f IN ARRAY ARRAY[
      'integration_circuit_allow(text,jsonb)', 'integration_circuit_record(text,jsonb,boolean,text)',
      'admin_integration_circuit_reset(text,text)', 'integration_circuit_defer(text,uuid,integer)',
      'intfw_oauth_tokens_save(text,text,text,timestamptz,text,text,timestamptz)',
      'intfw_oauth_refresh_failed(text,text,text,text)'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    END LOOP;
  END IF;
END $$;

-- Data reset: breaker state is operational state (KEEP, like delivery logs).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_circuit_breakers''' IN def) = 0 THEN
    IF position('''mail_outbox'', ' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: log anchor was not found'; END IF;
    def := replace(def, '''mail_outbox'', ', '''mail_outbox'', ''integration_circuit_breakers'', ');
    EXECUTE def;
  END IF;
END $$;


-- 4298 made automation_event_outbox.subject_key NOT NULL and taught the
-- one intake to write it, but the Site Hub emit-failure recorder (12415)
-- still inserts without it, so a recorded failure raised instead of
-- queueing for the one drain retry. Same function, subject_key written
-- by the canonical derivation; owner and ACL are preserved by REPLACE.
CREATE OR REPLACE FUNCTION public.site_hub_record_emit_failure(
  p_source text, p_event text, p_subject jsonb, p_key text, p_error text
) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  INSERT INTO public.automation_event_outbox
    (source, event, subject, subject_key, dedupe_key, status, attempts, last_error, available_at)
  VALUES (p_source, p_event, p_subject,
          public.automation_event_subject_key(p_subject, p_key), p_key,
          'pending', 0, left(p_error, 500), now())
  ON CONFLICT (dedupe_key) DO NOTHING;
EXCEPTION WHEN OTHERS THEN
  RAISE EXCEPTION 'site hub % event % could not be emitted or recorded (%): %',
    p_source, p_key, SQLERRM, p_error;
END $$;
