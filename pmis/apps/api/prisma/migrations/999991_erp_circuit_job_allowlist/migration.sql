-- 999991_erp_circuit_job_allowlist (#4272 ERP union): late-binding delta
-- over 99994_integration_circuit_deadletter (already on main; its applied
-- text is never edited). The ERP item-mirror run signs as job erp_sync and
-- the external-monitoring heartbeat as external_monitor; both must be
-- admitted at the one circuit-breaker engine's doors
-- (integration_circuit_allow / integration_circuit_record) beside
-- integration_send, outbound_send and ext_verify. Only those two door
-- definitions are restated, byte-identical to the #4272 carrier text apart
-- from the two added job names; every other 99994 object is untouched.
-- Sorts after 99994 and 99998 in lexicographic migration order, before
-- 99999, so the widened doors are final. Mirror:
-- db/sql/999991_erp_circuit_job_allowlist.sql (byte-identical).
-- Additive, SAFE TO REPEAT.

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

