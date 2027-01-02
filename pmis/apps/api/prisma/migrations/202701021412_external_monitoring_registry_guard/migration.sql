-- 202701021412_external_monitoring_registry_guard: the central settings registry
-- declaration for observability.external_monitoring (seeded by 12621,
-- ARCH46-21) and the data-reset KEEP classification of the external
-- monitoring state and delivery rows. Migration 12621 replays before 9639
-- creates settings_registry in lexicographic order on a fresh install, so
-- the declaration cannot live in 12621 itself (the 9983/9987/9992 guard
-- pattern). Renumbered from 99966 on 2026-12-25 (item 33): 99966 keeper
-- is m365_files_sharepoint_onedrive on main; 999661 verified free on main,
-- in the main registry and among carriers active since 2026-12-23.
-- 999661 sorts after 9639/9640 and after 9113, before the 9997 policy
-- sweep and the 9998 definer patch in lexicographic order, and also carries the package-55
-- incident link table/doors (they FK support_tickets from 9704, which
-- replays after 12621), before the 9997 policy sweep and the 9998 definer
-- patch in lexicographic order. Mirror:
-- db/sql/202701021412_external_monitoring_registry_guard.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('observability.external_monitoring', 'observability', 'object',
   '{"enabled": false, "heartbeat_interval_minutes": 5, "failure_threshold": 3, "alert_cooldown_minutes": 60, "escalation_after_minutes": 60, "escalation_repeat_minutes": 240, "escalation_max_repeats": 3, "retention_days": 90, "timeout_ms": 5000, "alert_on_recovery": true, "include_health_words": true, "heartbeat_url_enc": null, "alert_url_enc": null, "providers": []}'::jsonb,
   'admin_set_external_monitor_settings', '/settings/system-health',
   'External independent monitoring (12621): sealed heartbeat/alert URLs, threshold, cooldown, escalation, retention. Off by default; activation is data-only.',
   'ARCH46-21 (12621), declared in guard 999661', now(), ARRAY['global'],
   '{"required_keys":["enabled","heartbeat_interval_minutes","failure_threshold","alert_cooldown_minutes","escalation_after_minutes","escalation_repeat_minutes","escalation_max_repeats","retention_days","timeout_ms","alert_on_recovery","include_health_words","heartbeat_url_enc","alert_url_enc","providers"]}'::jsonb,
   '{"control":"json","section":"observability","label_en":"External monitoring","label_ar":"المراقبة الخارجية","order":113}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/settings/system-health","en":"System health settings","ar":"إعدادات سلامة النظام"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Data reset coverage (0152 pattern, as 9992): the monitoring state and the
-- delivery history are operational evidence (KEEP, like client_error_alerts
-- of 9113); the delivery rows are purged by their own retention job. A KEEP
-- table needs no delete order, but the reset role needs SELECT and UPDATE
-- on it (0152 coverage check). Idempotent: a table already in the plan is
-- left alone.
-- ARC-03: data-reset classification as cat_reset_table rows (data_reset_plan reads the catalogue; converted from the stored-text patch in 202701021412_external_monitoring_registry_guard).
SELECT public.cat_reset_table_upsert('external_monitor_state', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021412_external_monitoring_registry_guard)');
SELECT public.cat_reset_table_upsert('external_monitor_pings', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021412_external_monitoring_registry_guard)');
SELECT public.cat_reset_table_upsert('external_monitor_links', 'keep', NULL, NULL, 0, NULL, 'ARC-03 catalogue row (202701021412_external_monitoring_registry_guard)');

GRANT SELECT, UPDATE ON public.external_monitor_state, public.external_monitor_pings, public.external_monitor_links TO sham_reset_owner;

-- Package 55: native monitoring providers (Prometheus/Grafana/Datadog/
-- Sentry/PagerDuty/Opsgenie/Zabbix) configured in the same settings value
-- (providers array, secrets sealed as secret_enc, never returned by cfg).
-- Inbound provider incidents link to the local support ticket here: one row
-- per provider+external incident (dedupe), FK to the ticket, FORCE RLS,
-- writes only through the definer door below.
CREATE TABLE IF NOT EXISTS public.external_monitor_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider text NOT NULL CHECK (provider IN
    ('prometheus','grafana','datadog','sentry','pagerduty','opsgenie','zabbix')),
  external_id text NOT NULL CHECK (char_length(external_id) BETWEEN 1 AND 200),
  ticket_id uuid REFERENCES public.support_tickets(id) ON DELETE SET NULL,
  state text NOT NULL DEFAULT 'firing' CHECK (state IN ('firing','resolved')),
  severity text NOT NULL DEFAULT 'warning' CHECK (char_length(severity) BETWEEN 1 AND 40),
  summary text NOT NULL DEFAULT '' CHECK (char_length(summary) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);
ALTER TABLE public.external_monitor_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.external_monitor_links FORCE ROW LEVEL SECURITY;
CREATE OR REPLACE FUNCTION public.external_monitor_links_touch() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN NEW.updated_at := now(); RETURN NEW; END $$;
DROP TRIGGER IF EXISTS external_monitor_links_touch_trg ON public.external_monitor_links;
CREATE TRIGGER external_monitor_links_touch_trg
  BEFORE UPDATE ON public.external_monitor_links
  FOR EACH ROW EXECUTE FUNCTION public.external_monitor_links_touch();

-- Apply one inbound provider incident to the local ticket, in sync:
-- firing creates (once, deduped) and opens the ticket; resolved resolves
-- the same ticket. Machine callers reach it only as the monitoring job
-- (the API verifies the provider secret first) or a settings admin.
CREATE OR REPLACE FUNCTION public.external_monitor_link_apply(
  p_provider text, p_external_id text, p_state text, p_severity text, p_summary text,
  p_conflict_policy text DEFAULT 'newest_wins')
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lnk public.external_monitor_links%ROWTYPE; v_ticket uuid; v_ref text;
BEGIN
  PERFORM public.arc19_caller_check('external_monitor_link_apply');
  IF NOT ((public.app_ctx() ->> 'via' = 'job'
           AND public.app_ctx_get('job_name') = 'external_monitor')
          OR public.app_actor_is_admin('settings', 'edit')) THEN
    RAISE EXCEPTION 'insufficient_privilege' USING ERRCODE = '42501',
      DETAIL = 'Monitoring incidents are applied only by its job or a settings admin.';
  END IF;
  IF p_provider NOT IN ('prometheus','grafana','datadog','sentry','pagerduty','opsgenie','zabbix')
     OR p_state NOT IN ('firing','resolved')
     OR char_length(coalesce(p_external_id, '')) NOT BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'invalid monitoring incident' USING ERRCODE = 'check_violation'; END IF;
  -- Conflict policy (point 6): keep_first never reopens a resolved incident.
  IF coalesce(p_conflict_policy, 'newest_wins') = 'keep_first' AND p_state = 'firing'
     AND EXISTS (SELECT 1 FROM public.external_monitor_links
                  WHERE provider = p_provider AND external_id = p_external_id
                    AND state = 'resolved') THEN
    SELECT * INTO lnk FROM public.external_monitor_links
     WHERE provider = p_provider AND external_id = p_external_id;
    RETURN jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
      'state', 'resolved', 'ticket_id', lnk.ticket_id, 'conflict', 'ignored_keep_first');
  END IF;
  INSERT INTO public.external_monitor_links (provider, external_id, state, severity, summary)
  VALUES (p_provider, p_external_id, p_state,
          left(coalesce(nullif(p_severity, ''), 'warning'), 40), left(coalesce(p_summary, ''), 300))
  ON CONFLICT (provider, external_id) DO UPDATE
    SET state = EXCLUDED.state, severity = EXCLUDED.severity, summary = EXCLUDED.summary
  RETURNING * INTO lnk;
  v_ticket := lnk.ticket_id;
  IF p_state = 'firing' AND v_ticket IS NULL THEN
    v_ref := 'TKT-' || to_char(now(), 'YYYY') || '-' || lpad(nextval('public.support_ticket_seq')::text, 4, '0');
    INSERT INTO public.support_tickets
      (ref, title, body, category, priority, state, reporter_id, delivery_mode, diagnostics)
    VALUES (v_ref, left(coalesce(nullif(p_summary, ''), 'Monitoring alert'), 300),
      'Opened automatically from ' || p_provider || ' incident ' || p_external_id
        || '. It resolves in sync when the provider resolves.',
      'incident',
      CASE WHEN lower(coalesce(p_severity, '')) IN ('critical','p1','high','error') THEN 'P1' ELSE 'P2' END,
      'sent', '00000000-0000-0000-0000-000000000000'::uuid, 'webhook',
      jsonb_build_object('provider', p_provider, 'external_id', p_external_id))
    RETURNING id INTO v_ticket;
    UPDATE public.external_monitor_links SET ticket_id = v_ticket WHERE id = lnk.id;
  ELSIF p_state = 'resolved' AND v_ticket IS NOT NULL THEN
    UPDATE public.support_tickets SET state = 'resolved', updated_at = now()
     WHERE id = v_ticket AND state NOT IN ('resolved','closed');
  END IF;
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('external_monitoring',
        'monitoring_' || p_state,
        jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                           'ticket_id', v_ticket, 'severity', p_severity),
        'monitoring:' || p_provider || ':' || p_external_id || ':' || p_state);
    EXCEPTION WHEN OTHERS THEN RAISE WARNING '[p1] swallowed SQL error: %', SQLERRM;
    END;
  END IF;
  PERFORM public.log_audit_write('external_monitor_incident_' || p_state,
    'external_monitor_link', lnk.id::text, NULL,
    jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
                       'ticket_id', v_ticket, 'state', p_state),
    'Inbound ' || p_provider || ' incident applied to the local ticket');
  RETURN jsonb_build_object('provider', p_provider, 'external_id', p_external_id,
    'state', p_state, 'ticket_id', v_ticket);
END $$;

-- Delivery log, cursor-paginated (point 6): newest first, no fixed cap.
CREATE OR REPLACE FUNCTION public.external_monitor_deliveries_page(
  p_before timestamptz, p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim integer := least(greatest(coalesce(p_limit, 50), 1), 500);
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'view') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  RETURN jsonb_build_object(
    'items', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.at DESC) FROM (
        SELECT at, kind, ok, status_code, error_code, latency_ms, attempt, delivery_state
          FROM public.external_monitor_pings
         WHERE p_before IS NULL OR at < p_before
         ORDER BY at DESC LIMIT lim) x), '[]'::jsonb),
    'next_cursor', (SELECT min(at)::text FROM (
        SELECT at FROM public.external_monitor_pings
         WHERE p_before IS NULL OR at < p_before
         ORDER BY at DESC LIMIT lim) y
       WHERE (SELECT count(*) FROM public.external_monitor_pings
               WHERE p_before IS NULL OR at < p_before) > lim));
END $$;

-- Full delete of one provider (point 5): config + sealed secret leave the
-- settings value and its incident links are deleted; local tickets stay as
-- historical records. Settings-edit admin only, audited.
CREATE OR REPLACE FUNCTION public.external_monitor_provider_delete(p_provider text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; kept jsonb; removed_links integer;
BEGIN
  IF NOT public.app_actor_is_admin('settings', 'edit') THEN
    RAISE EXCEPTION 'action_forbidden' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a reason of at least 3 characters is required' USING ERRCODE = 'check_violation'; END IF;
  SELECT value INTO v FROM public.settings WHERE key = 'observability.external_monitoring';
  SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO kept
    FROM jsonb_array_elements(coalesce(v -> 'providers', '[]'::jsonb)) e
   WHERE e ->> 'provider' <> p_provider;
  UPDATE public.settings
     SET value = jsonb_set(coalesce(v, '{}'::jsonb), ARRAY['providers'], kept),
         updated_by = public.app_actor(), updated_at = now()
   WHERE key = 'observability.external_monitoring';
  DELETE FROM public.external_monitor_links WHERE provider = p_provider;
  GET DIAGNOSTICS removed_links = ROW_COUNT;
  PERFORM public.log_audit_write('external_monitor_provider_deleted', 'setting',
    'observability.external_monitoring', NULL,
    jsonb_build_object('provider', p_provider, 'links_deleted', removed_links),
    btrim(p_reason));
  RETURN jsonb_build_object('provider', p_provider, 'deleted', true, 'links_deleted', removed_links);
END $$;


DO $$
DECLARE f text; owner_role text;
BEGIN
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'sham_definer') ORDER BY (rolname = 'sham_definer') DESC LIMIT 1;
  FOREACH f IN ARRAY ARRAY[
    'external_monitor_link_apply(text,text,text,text,text,text)',
    'external_monitor_deliveries_page(timestamptz,integer)',
    'external_monitor_provider_delete(text,text)'] LOOP
    IF owner_role IS NOT NULL THEN EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, owner_role); END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_app', f); END IF;
  END LOOP;
  IF owner_role IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.external_monitor_links OWNER TO %I', owner_role);
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_monitoring_registry_guard_applied', 'workflow', NULL,
  jsonb_build_object('migration', 999661, 'registered', 1,
    'keep', jsonb_build_array('external_monitor_state', 'external_monitor_pings')),
  'The external monitoring settings key registered in the central registry and its state/delivery rows classified KEEP in the data reset plan (migration 999661, ARCH46-21).');
