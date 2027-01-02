-- 202701021300_integration_execution_auditor (INT-EXEC-AUDITOR): the
-- integration execution auditor. One continuous audit over the executions
-- of the EXISTING integration engines - ERP links/runs/deliveries/outbox/
-- conflicts (9569-9581), inbound sources/requests (4084), outbound
-- deliveries (0613) and circuit breakers (99994) - never a parallel
-- engine, queue or register. It reads those tables in bounded batches
-- (settings batch_size, cursor-style LIMIT per rule, row-by-row upsert;
-- no scan loads every record, user or site into memory and no hard cap
-- on users or sites exists anywhere in it), records one deduplicated
-- finding per (rule, subject) with evidence made of ids and counts only
-- (never a payload, secret or signature), auto-resolves a finding when
-- a complete scan of its rule no longer sees it, and alerts System
-- Admins through the central notifications unit (the 99994
-- integration_resilience_alert door) for new findings at or above the
-- configured severity. Every threshold, rule switch, the interval, the
-- batch size and retention are Settings (integrations.auditor, visible
-- AR/EN screen Settings > Integration > Execution auditor, reason +
-- If-Match version + audit, restore-defaults from the same screen).
-- Doors: admin.integrations or admin.settings view/edit; the tick runs
-- only as the signed integration_auditor job (registered, seeded ON,
-- the settings switch is the admin lock). Tables: FORCE RLS, no policy,
-- only the SECURITY DEFINER doors below (owner pmis_definer, BYPASSRLS).
-- Mirror: db/sql/202701021300_integration_execution_auditor.sql
-- (byte-identical). Additive, SAFE TO REPEAT.

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.integration_audit_findings (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  fingerprint   text NOT NULL UNIQUE CHECK (char_length(fingerprint) BETWEEN 3 AND 300),
  rule          text NOT NULL CHECK (rule IN ('stuck_run','failed_runs','dead_deliveries','stuck_deliveries',
                    'outbox_backlog','open_conflicts','inbound_dead','inbound_rejected','circuit_open',
                    'credential_expiry','link_no_success')),
  severity      text NOT NULL CHECK (severity IN ('info','low','medium','high','critical')),
  subject_type  text NOT NULL CHECK (char_length(subject_type) BETWEEN 3 AND 60),
  subject_id    text NOT NULL CHECK (char_length(subject_id) BETWEEN 1 AND 200),
  subject_label text NOT NULL DEFAULT '' CHECK (char_length(subject_label) <= 200),
  evidence      jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence) = 'object'),
  state         text NOT NULL DEFAULT 'open' CHECK (state IN ('open','acknowledged','resolved','suppressed')),
  occurrences   integer NOT NULL DEFAULT 1 CHECK (occurrences >= 1),
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz NOT NULL DEFAULT now(),
  resolved_at   timestamptz,
  acknowledged_by uuid,
  acknowledged_at timestamptz,
  suppressed_until timestamptz,
  row_version   integer NOT NULL DEFAULT 1
);
CREATE INDEX IF NOT EXISTS integration_audit_findings_state_idx
  ON public.integration_audit_findings (state, severity, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS integration_audit_findings_rule_idx
  ON public.integration_audit_findings (rule, state, last_seen_at DESC);

CREATE TABLE IF NOT EXISTS public.integration_audit_runs (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger     text NOT NULL CHECK (trigger IN ('job','manual')),
  status      text NOT NULL DEFAULT 'running' CHECK (status IN ('running','ok','failed')),
  summary     jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(summary) = 'object'),
  started_at  timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS integration_audit_runs_started_idx
  ON public.integration_audit_runs (started_at DESC);

ALTER TABLE public.integration_audit_findings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_audit_findings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_audit_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integration_audit_runs FORCE ROW LEVEL SECURITY;
REVOKE ALL ON public.integration_audit_findings, public.integration_audit_runs FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.integration_audit_findings, public.integration_audit_runs TO sham_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.integration_audit_findings, public.integration_audit_runs TO sham_reset_owner';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')) THEN
    EXECUTE format('REVOKE ALL ON public.integration_audit_findings, public.integration_audit_runs FROM %s',
      (SELECT string_agg(quote_ident(rolname), ', ') FROM pg_roles WHERE rolname IN ('sham_app','pmis_app')));
  END IF;
END $$;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('integrations.auditor',
   '{"version":1,"enabled":true,"interval_minutes":15,"batch_size":200,"notify_admins":true,"notify_min_severity":"high","auto_resolve":true,"retention_days":180,"rules":{"stuck_run":true,"failed_runs":true,"dead_deliveries":true,"stuck_deliveries":true,"outbox_backlog":true,"open_conflicts":true,"inbound_dead":true,"inbound_rejected":true,"circuit_open":true,"credential_expiry":true,"link_no_success":true},"thresholds":{"stuck_run_minutes":120,"queued_run_minutes":240,"failed_run_count":3,"failed_run_window_hours":24,"dead_delivery_count":1,"dead_window_hours":24,"stuck_delivery_minutes":180,"outbox_oldest_minutes":120,"outbox_backlog_count":1000,"conflict_age_hours":72,"inbound_dead_count":1,"inbound_rejected_count":20,"inbound_window_hours":24,"credential_expiry_days":14,"link_no_success_hours":48},"ai":{"enabled":false,"max_findings":50,"max_advice_chars":4000,"language":"auto"}}'::jsonb,
   'Integration execution auditor (INT-EXEC-AUDITOR): rule switches, thresholds, interval, batch size, alert severity and retention. Changed only through admin_save_integration_auditor_settings.',
   now())
ON CONFLICT (key) DO NOTHING;

-- Resolved settings with safe defaults and ranges; a stored value outside
-- a range is clamped, never trusted raw. Ranges are technical protection
-- only and every one of them is set from the Settings screen.
CREATE OR REPLACE FUNCTION public.integration_auditor_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; r jsonb; t jsonb; a jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'integrations.auditor';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  r := CASE WHEN jsonb_typeof(v -> 'rules') = 'object' THEN v -> 'rules' ELSE '{}'::jsonb END;
  t := CASE WHEN jsonb_typeof(v -> 'thresholds') = 'object' THEN v -> 'thresholds' ELSE '{}'::jsonb END;
  a := CASE WHEN jsonb_typeof(v -> 'ai') = 'object' THEN v -> 'ai' ELSE '{}'::jsonb END;
  RETURN jsonb_build_object(
    'version', coalesce((v ->> 'version')::int, 1),
    'enabled', coalesce((v ->> 'enabled')::boolean, true),
    'interval_minutes', least(greatest(coalesce((v ->> 'interval_minutes')::int, 15), 1), 1440),
    'batch_size', least(greatest(coalesce((v ->> 'batch_size')::int, 200), 10), 5000),
    'notify_admins', coalesce((v ->> 'notify_admins')::boolean, true),
    'notify_min_severity', CASE WHEN v ->> 'notify_min_severity' IN ('info','low','medium','high','critical')
                                THEN v ->> 'notify_min_severity' ELSE 'high' END,
    'auto_resolve', coalesce((v ->> 'auto_resolve')::boolean, true),
    'retention_days', least(greatest(coalesce((v ->> 'retention_days')::int, 180), 7), 3650),
    'rules', jsonb_build_object(
      'stuck_run', coalesce((r ->> 'stuck_run')::boolean, true),
      'failed_runs', coalesce((r ->> 'failed_runs')::boolean, true),
      'dead_deliveries', coalesce((r ->> 'dead_deliveries')::boolean, true),
      'stuck_deliveries', coalesce((r ->> 'stuck_deliveries')::boolean, true),
      'outbox_backlog', coalesce((r ->> 'outbox_backlog')::boolean, true),
      'open_conflicts', coalesce((r ->> 'open_conflicts')::boolean, true),
      'inbound_dead', coalesce((r ->> 'inbound_dead')::boolean, true),
      'inbound_rejected', coalesce((r ->> 'inbound_rejected')::boolean, true),
      'circuit_open', coalesce((r ->> 'circuit_open')::boolean, true),
      'credential_expiry', coalesce((r ->> 'credential_expiry')::boolean, true),
      'link_no_success', coalesce((r ->> 'link_no_success')::boolean, true)),
    'thresholds', jsonb_build_object(
      'stuck_run_minutes', least(greatest(coalesce((t ->> 'stuck_run_minutes')::int, 120), 5), 10080),
      'queued_run_minutes', least(greatest(coalesce((t ->> 'queued_run_minutes')::int, 240), 5), 10080),
      'failed_run_count', least(greatest(coalesce((t ->> 'failed_run_count')::int, 3), 1), 100000),
      'failed_run_window_hours', least(greatest(coalesce((t ->> 'failed_run_window_hours')::int, 24), 1), 8760),
      'dead_delivery_count', least(greatest(coalesce((t ->> 'dead_delivery_count')::int, 1), 1), 100000),
      'dead_window_hours', least(greatest(coalesce((t ->> 'dead_window_hours')::int, 24), 1), 8760),
      'stuck_delivery_minutes', least(greatest(coalesce((t ->> 'stuck_delivery_minutes')::int, 180), 5), 10080),
      'outbox_oldest_minutes', least(greatest(coalesce((t ->> 'outbox_oldest_minutes')::int, 120), 5), 10080),
      'outbox_backlog_count', least(greatest(coalesce((t ->> 'outbox_backlog_count')::int, 1000), 1), 10000000),
      'conflict_age_hours', least(greatest(coalesce((t ->> 'conflict_age_hours')::int, 72), 1), 8760),
      'inbound_dead_count', least(greatest(coalesce((t ->> 'inbound_dead_count')::int, 1), 1), 100000),
      'inbound_rejected_count', least(greatest(coalesce((t ->> 'inbound_rejected_count')::int, 20), 1), 100000),
      'inbound_window_hours', least(greatest(coalesce((t ->> 'inbound_window_hours')::int, 24), 1), 8760),
      'credential_expiry_days', least(greatest(coalesce((t ->> 'credential_expiry_days')::int, 14), 1), 365),
      'link_no_success_hours', least(greatest(coalesce((t ->> 'link_no_success_hours')::int, 48), 1), 8760)),
    -- Optional advisory AI layer (Gemini ruling): separate switch, off by
    -- default; disabling it never stops the audit engine. can_execute is
    -- hard false and HITL is mandatory - neither is a setting.
    'ai', jsonb_build_object(
      'enabled', coalesce((a ->> 'enabled')::boolean, false),
      'max_findings', least(greatest(coalesce((a ->> 'max_findings')::int, 50), 1), 500),
      'max_advice_chars', least(greatest(coalesce((a ->> 'max_advice_chars')::int, 4000), 200), 20000),
      'language', CASE WHEN a ->> 'language' IN ('auto','ar','en') THEN a ->> 'language' ELSE 'auto' END,
      'can_execute', false,
      'hitl_required', true));
END $$;

CREATE OR REPLACE FUNCTION public.integration_auditor_severity_rank(p text) RETURNS integer
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE p WHEN 'info' THEN 0 WHEN 'low' THEN 1 WHEN 'medium' THEN 2
                WHEN 'high' THEN 3 WHEN 'critical' THEN 4 ELSE 2 END
$$;

-- One scan. Internal: only the signed job tick and the admin run door
-- reach it (both check first); EXECUTE is revoked from PUBLIC/app roles.
CREATE OR REPLACE FUNCTION public.integration_auditor_scan(p_trigger text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  cfg jsonb := public.integration_auditor_cfg();
  batch int := (cfg ->> 'batch_size')::int;
  t jsonb := cfg -> 'thresholds';
  rules jsonb := cfg -> 'rules';
  run_id uuid; started timestamptz := now();
  cand record; seen jsonb := '{}'::jsonb; complete text[] := '{}';
  n_new int := 0; n_updated int := 0; n_resolved int := 0; n_alert int := 0; n_purged int := 0;
  was_new boolean; rule_name text;
BEGIN
  INSERT INTO public.integration_audit_runs (trigger) VALUES (p_trigger) RETURNING id INTO run_id;
  FOR cand IN
    SELECT * FROM (
      (SELECT 'stuck_run:' || r.id::text AS fingerprint, 'stuck_run' AS rule, 'high' AS severity,
              'integration_run' AS subject_type, r.id::text AS subject_id, l.label AS subject_label,
              jsonb_build_object('link_id', r.link_id, 'kind', r.kind, 'status', r.status,
                'age_minutes', floor(extract(epoch FROM (now() - coalesce(r.started_at, r.created_at))) / 60)::int) AS evidence
       FROM public.integration_runs r JOIN public.integration_links l ON l.id = r.link_id
       WHERE (rules ->> 'stuck_run')::boolean
         AND ((r.status = 'running' AND coalesce(r.started_at, r.created_at) < now() - make_interval(mins => (t ->> 'stuck_run_minutes')::int))
           OR (r.status = 'queued' AND r.created_at < now() - make_interval(mins => (t ->> 'queued_run_minutes')::int)))
       ORDER BY r.created_at LIMIT batch)
      UNION ALL
      (SELECT 'failed_runs:' || x.link_id::text, 'failed_runs', 'high', 'integration_link', x.link_id::text, x.label,
              jsonb_build_object('failed', x.n, 'window_hours', (t ->> 'failed_run_window_hours')::int)
       FROM (SELECT r.link_id, l.label, count(*)::int AS n FROM public.integration_runs r
             JOIN public.integration_links l ON l.id = r.link_id
             WHERE (rules ->> 'failed_runs')::boolean AND r.status = 'failed'
               AND r.created_at >= now() - make_interval(hours => (t ->> 'failed_run_window_hours')::int)
             GROUP BY r.link_id, l.label
             HAVING count(*) >= (t ->> 'failed_run_count')::int) x
       ORDER BY x.n DESC LIMIT batch)
      UNION ALL
      (SELECT 'dead_deliveries:erp:' || x.link_id::text, 'dead_deliveries', 'high', 'integration_link', x.link_id::text, x.label,
              jsonb_build_object('dead', x.n, 'window_hours', (t ->> 'dead_window_hours')::int, 'source', 'erp')
       FROM (SELECT d.link_id, l.label, count(*)::int AS n FROM public.integration_deliveries d
             JOIN public.integration_links l ON l.id = d.link_id
             WHERE (rules ->> 'dead_deliveries')::boolean AND d.status = 'dead'
               AND coalesce(d.dead_at, d.created_at) >= now() - make_interval(hours => (t ->> 'dead_window_hours')::int)
             GROUP BY d.link_id, l.label
             HAVING count(*) >= (t ->> 'dead_delivery_count')::int) x
       ORDER BY x.n DESC LIMIT batch)
      UNION ALL
      (SELECT 'dead_deliveries:outbound:' || x.destination_id::text, 'dead_deliveries', 'medium', 'outbound_destination',
              x.destination_id::text, x.label,
              jsonb_build_object('dead', x.n, 'window_hours', (t ->> 'dead_window_hours')::int, 'source', 'outbound')
       FROM (SELECT d.destination_id, o.label, count(*)::int AS n FROM public.outbound_deliveries d
             JOIN public.outbound_destinations o ON o.id = d.destination_id
             WHERE (rules ->> 'dead_deliveries')::boolean AND d.status = 'dead'
               AND d.created_at >= now() - make_interval(hours => (t ->> 'dead_window_hours')::int)
             GROUP BY d.destination_id, o.label
             HAVING count(*) >= (t ->> 'dead_delivery_count')::int) x
       ORDER BY x.n DESC LIMIT batch)
      UNION ALL
      (SELECT 'stuck_deliveries:erp:' || x.link_id::text, 'stuck_deliveries', 'medium', 'integration_link', x.link_id::text, x.label,
              jsonb_build_object('stuck', x.n, 'oldest_next_attempt_at', x.oldest, 'source', 'erp')
       FROM (SELECT d.link_id, l.label, count(*)::int AS n, min(d.next_attempt_at) AS oldest
             FROM public.integration_deliveries d JOIN public.integration_links l ON l.id = d.link_id
             WHERE (rules ->> 'stuck_deliveries')::boolean AND d.status = 'queued'
               AND d.next_attempt_at < now() - make_interval(mins => (t ->> 'stuck_delivery_minutes')::int)
             GROUP BY d.link_id, l.label) x
       ORDER BY x.oldest LIMIT batch)
      UNION ALL
      (SELECT 'stuck_deliveries:outbound:' || x.destination_id::text, 'stuck_deliveries', 'medium', 'outbound_destination',
              x.destination_id::text, x.label,
              jsonb_build_object('stuck', x.n, 'oldest_next_attempt_at', x.oldest, 'source', 'outbound')
       FROM (SELECT d.destination_id, o.label, count(*)::int AS n, min(d.next_attempt_at) AS oldest
             FROM public.outbound_deliveries d JOIN public.outbound_destinations o ON o.id = d.destination_id
             WHERE (rules ->> 'stuck_deliveries')::boolean AND d.status = 'queued'
               AND d.next_attempt_at < now() - make_interval(mins => (t ->> 'stuck_delivery_minutes')::int)
             GROUP BY d.destination_id, o.label) x
       ORDER BY x.oldest LIMIT batch)
      UNION ALL
      (SELECT 'outbox_backlog:global', 'outbox_backlog', 'high', 'integration_outbox', 'global', '',
              jsonb_build_object('backlog_at_least', x.n, 'oldest_occurred_at', x.oldest)
       FROM (SELECT count(*)::int AS n, min(occurred_at) AS oldest FROM (
               SELECT occurred_at FROM public.integration_outbox WHERE processed_at IS NULL
               ORDER BY id LIMIT (t ->> 'outbox_backlog_count')::int) s) x
       WHERE (rules ->> 'outbox_backlog')::boolean AND x.oldest IS NOT NULL
         AND (x.n >= (t ->> 'outbox_backlog_count')::int
           OR x.oldest < now() - make_interval(mins => (t ->> 'outbox_oldest_minutes')::int))
       LIMIT 1)
      UNION ALL
      (SELECT 'open_conflicts:' || x.link_id::text, 'open_conflicts', 'medium', 'integration_link', x.link_id::text, x.label,
              jsonb_build_object('open', x.n, 'oldest_created_at', x.oldest)
       FROM (SELECT c.link_id, l.label, count(*)::int AS n, min(c.created_at) AS oldest
             FROM public.integration_conflicts c JOIN public.integration_links l ON l.id = c.link_id
             WHERE (rules ->> 'open_conflicts')::boolean AND c.state = 'open'
               AND c.created_at < now() - make_interval(hours => (t ->> 'conflict_age_hours')::int)
             GROUP BY c.link_id, l.label) x
       ORDER BY x.oldest LIMIT batch)
      UNION ALL
      (SELECT 'inbound_dead:' || x.source_id::text, 'inbound_dead', 'high', 'inbound_source', x.source_id::text, x.label,
              jsonb_build_object('dead', x.n, 'window_hours', (t ->> 'inbound_window_hours')::int)
       FROM (SELECT q.source_id, s.label, count(*)::int AS n FROM public.inbound_requests q
             JOIN public.inbound_sources s ON s.id = q.source_id
             WHERE (rules ->> 'inbound_dead')::boolean AND q.status = 'dead'
               AND q.received_at >= now() - make_interval(hours => (t ->> 'inbound_window_hours')::int)
             GROUP BY q.source_id, s.label
             HAVING count(*) >= (t ->> 'inbound_dead_count')::int) x
       ORDER BY x.n DESC LIMIT batch)
      UNION ALL
      (SELECT 'inbound_rejected:' || x.source_id::text, 'inbound_rejected', 'medium', 'inbound_source', x.source_id::text, x.label,
              jsonb_build_object('rejected', x.n, 'window_hours', (t ->> 'inbound_window_hours')::int)
       FROM (SELECT q.source_id, s.label, count(*)::int AS n FROM public.inbound_requests q
             JOIN public.inbound_sources s ON s.id = q.source_id
             WHERE (rules ->> 'inbound_rejected')::boolean AND q.status = 'rejected'
               AND q.received_at >= now() - make_interval(hours => (t ->> 'inbound_window_hours')::int)
             GROUP BY q.source_id, s.label
             HAVING count(*) >= (t ->> 'inbound_rejected_count')::int) x
       ORDER BY x.n DESC LIMIT batch)
      UNION ALL
      (SELECT 'circuit_open:' || c.circuit_key, 'circuit_open', 'high', 'circuit_breaker', c.circuit_key, c.circuit_key,
              jsonb_build_object('state', c.state, 'consecutive_failures', c.consecutive_failures,
                'opened_at', c.opened_at, 'total_opened', c.total_opened)
       FROM public.integration_circuit_breakers c
       WHERE (rules ->> 'circuit_open')::boolean AND c.state IN ('open','half_open')
       ORDER BY c.opened_at NULLS LAST LIMIT batch)
      UNION ALL
      (SELECT 'credential_expiry:identity:' || i.id::text, 'credential_expiry',
              CASE WHEN i.expires_at < now() THEN 'critical' ELSE 'medium' END,
              'integration_identity', i.id::text, i.label,
              jsonb_build_object('link_id', i.link_id, 'expires_at', i.expires_at, 'source', 'erp_identity')
       FROM public.integration_identities i
       WHERE (rules ->> 'credential_expiry')::boolean AND i.revoked_at IS NULL
         AND i.expires_at < now() + make_interval(days => (t ->> 'credential_expiry_days')::int)
       ORDER BY i.expires_at LIMIT batch)
      UNION ALL
      (SELECT 'credential_expiry:inbound_key:' || k.id::text, 'credential_expiry',
              CASE WHEN k.expires_at < now() THEN 'critical' ELSE 'medium' END,
              'inbound_key', k.id::text, k.key_id,
              jsonb_build_object('source_id', k.source_id, 'expires_at', k.expires_at, 'source', 'inbound_key')
       FROM public.inbound_keys k
       WHERE (rules ->> 'credential_expiry')::boolean AND k.status = 'active'
         AND k.expires_at IS NOT NULL
         AND k.expires_at < now() + make_interval(days => (t ->> 'credential_expiry_days')::int)
       ORDER BY k.expires_at LIMIT batch)
      UNION ALL
      (SELECT 'link_no_success:' || l.id::text, 'link_no_success', 'medium', 'integration_link', l.id::text, l.label,
              jsonb_build_object('mode', l.mode, 'window_hours', (t ->> 'link_no_success_hours')::int)
       FROM public.integration_links l
       WHERE (rules ->> 'link_no_success')::boolean AND l.enabled AND l.archived_at IS NULL AND l.mode = 'live'
         AND EXISTS (SELECT 1 FROM public.integration_runs r WHERE r.link_id = l.id)
         AND NOT EXISTS (SELECT 1 FROM public.integration_runs r WHERE r.link_id = l.id AND r.status = 'ok'
               AND coalesce(r.finished_at, r.created_at) >= now() - make_interval(hours => (t ->> 'link_no_success_hours')::int))
       ORDER BY l.label LIMIT batch)
    ) candidates
  LOOP
    seen := jsonb_set(seen, ARRAY[cand.rule],
      to_jsonb(coalesce((seen ->> cand.rule)::int, 0) + 1));
    INSERT INTO public.integration_audit_findings
      (fingerprint, rule, severity, subject_type, subject_id, subject_label, evidence)
    VALUES (cand.fingerprint, cand.rule, cand.severity, cand.subject_type, cand.subject_id,
            left(coalesce(cand.subject_label, ''), 200), cand.evidence)
    ON CONFLICT (fingerprint) DO UPDATE SET
      severity = EXCLUDED.severity, subject_label = EXCLUDED.subject_label,
      evidence = EXCLUDED.evidence, last_seen_at = now(),
      occurrences = public.integration_audit_findings.occurrences + 1,
      state = CASE WHEN public.integration_audit_findings.state = 'suppressed'
                     AND public.integration_audit_findings.suppressed_until > now() THEN 'suppressed'
                   WHEN public.integration_audit_findings.state = 'acknowledged' THEN 'acknowledged'
                   ELSE 'open' END,
      resolved_at = NULL, row_version = public.integration_audit_findings.row_version + 1
    RETURNING (xmax = 0) INTO was_new;
    IF was_new THEN
      n_new := n_new + 1;
      IF public.integration_auditor_severity_rank(cand.severity)
           >= public.integration_auditor_severity_rank(cfg ->> 'notify_min_severity') THEN
        n_alert := n_alert + 1;
      END IF;
    ELSE
      n_updated := n_updated + 1;
    END IF;
  END LOOP;

  -- A rule scan is complete only when it returned fewer than one batch;
  -- auto-resolve never guesses about subjects beyond the batch.
  FOREACH rule_name IN ARRAY ARRAY['stuck_run','failed_runs','dead_deliveries','stuck_deliveries',
      'outbox_backlog','open_conflicts','inbound_dead','inbound_rejected','circuit_open',
      'credential_expiry','link_no_success'] LOOP
    IF (rules ->> rule_name)::boolean AND coalesce((seen ->> rule_name)::int, 0) < batch THEN
      complete := complete || rule_name;
    END IF;
  END LOOP;
  IF (cfg ->> 'auto_resolve')::boolean AND cardinality(complete) > 0 THEN
    UPDATE public.integration_audit_findings
       SET state = 'resolved', resolved_at = now(), row_version = row_version + 1
     WHERE state IN ('open','acknowledged') AND rule = ANY (complete) AND last_seen_at < started;
    GET DIAGNOSTICS n_resolved = ROW_COUNT;
  END IF;

  DELETE FROM public.integration_audit_findings
   WHERE id IN (SELECT id FROM public.integration_audit_findings
                WHERE state = 'resolved'
                  AND resolved_at < now() - make_interval(days => (cfg ->> 'retention_days')::int)
                ORDER BY resolved_at LIMIT batch);
  GET DIAGNOSTICS n_purged = ROW_COUNT;

  IF (cfg ->> 'notify_admins')::boolean AND n_alert > 0 THEN
    PERFORM public.integration_resilience_alert(
      'Integration execution auditor: ' || n_alert || ' new finding(s)',
      'New integration execution findings at or above ' || (cfg ->> 'notify_min_severity')
        || ' severity. Open Settings > Integration > Execution auditor.',
      '/admin/settings/integration/auditor');
  END IF;

  UPDATE public.integration_audit_runs SET status = 'ok', finished_at = now(),
    summary = jsonb_build_object('batch_size', batch, 'seen_by_rule', seen,
      'complete_rules', to_jsonb(complete), 'new', n_new, 'updated', n_updated,
      'resolved', n_resolved, 'purged', n_purged, 'alerted', n_alert)
   WHERE id = run_id;
  RETURN jsonb_build_object('run_id', run_id, 'trigger', p_trigger, 'new', n_new,
    'updated', n_updated, 'resolved', n_resolved, 'purged', n_purged, 'alerted', n_alert,
    'seen_by_rule', seen, 'complete_rules', to_jsonb(complete));
END $$;

-- The signed job tick: interval-gated by the last finished run.
CREATE OR REPLACE FUNCTION public.integration_auditor_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.integration_auditor_cfg(); last_at timestamptz;
BEGIN
  IF coalesce(public.app_ctx_get('job_name'), '') <> 'integration_auditor' THEN
    RAISE EXCEPTION 'integration_auditor_tick: signed integration_auditor job required'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT (cfg ->> 'enabled')::boolean THEN
    RETURN jsonb_build_object('skipped', 'disabled');
  END IF;
  SELECT max(started_at) INTO last_at FROM public.integration_audit_runs WHERE trigger = 'job';
  IF last_at IS NOT NULL
     AND last_at > now() - make_interval(mins => (cfg ->> 'interval_minutes')::int) THEN
    RETURN jsonb_build_object('skipped', 'interval', 'last_started_at', last_at);
  END IF;
  RETURN public.integration_auditor_scan('job');
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_auditor_overview(
  p_state text, p_rule text, p_limit integer, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE lim int := least(greatest(coalesce(p_limit, 50), 1), 500);
        cur_at timestamptz; cur_id uuid;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view')
       OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view')
       OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_cursor IS NOT NULL AND p_cursor <> '' THEN
    cur_at := split_part(p_cursor, '|', 1)::timestamptz;
    cur_id := split_part(p_cursor, '|', 2)::uuid;
  END IF;
  RETURN jsonb_build_object(
    'settings', public.integration_auditor_cfg(),
    'counts', coalesce((SELECT jsonb_object_agg(state, n) FROM (
        SELECT state, count(*)::int AS n FROM public.integration_audit_findings GROUP BY state) c), '{}'::jsonb),
    'by_rule', coalesce((SELECT jsonb_object_agg(rule, n) FROM (
        SELECT rule, count(*)::int AS n FROM public.integration_audit_findings
        WHERE state IN ('open','acknowledged') GROUP BY rule) c), '{}'::jsonb),
    'last_run', (SELECT to_jsonb(r) FROM public.integration_audit_runs r ORDER BY started_at DESC LIMIT 1),
    'findings', coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'last_seen_at' DESC) FROM (
        SELECT jsonb_build_object('id', f.id, 'rule', f.rule, 'severity', f.severity,
          'subject_type', f.subject_type, 'subject_id', f.subject_id, 'subject_label', f.subject_label,
          'evidence', f.evidence, 'state', f.state, 'occurrences', f.occurrences,
          'first_seen_at', f.first_seen_at, 'last_seen_at', f.last_seen_at,
          'resolved_at', f.resolved_at, 'suppressed_until', f.suppressed_until,
          'row_version', f.row_version) AS row
        FROM public.integration_audit_findings f
        WHERE (p_state IS NULL OR p_state = '' OR f.state = p_state)
          AND (p_rule IS NULL OR p_rule = '' OR f.rule = p_rule)
          AND (cur_at IS NULL OR (f.last_seen_at, f.id) < (cur_at, cur_id))
        ORDER BY f.last_seen_at DESC, f.id DESC LIMIT lim) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_save_integration_auditor_settings(
  p_value jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; after jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object' THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'integrations.auditor' FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF p_version IS NOT NULL AND coalesce((cur ->> 'version')::int, 1) <> p_version THEN
    PERFORM public.wf_err('version_conflict');
  END IF;
  after := p_value || jsonb_build_object('version', coalesce((cur ->> 'version')::int, 1) + 1);
  UPDATE public.settings SET value = after, updated_at = now() WHERE key = 'integrations.auditor';
  PERFORM public.ext_audit('integration_auditor_settings_saved', 'setting', 'integrations.auditor',
    cur, public.integration_auditor_cfg(), btrim(p_reason));
  RETURN jsonb_build_object('key', 'integrations.auditor', 'settings', public.integration_auditor_cfg());
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_auditor_finding_action(
  p_id uuid, p_action text, p_reason text, p_suppress_days integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE f public.integration_audit_findings%ROWTYPE;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_action NOT IN ('acknowledge','resolve','suppress','reopen') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  SELECT * INTO f FROM public.integration_audit_findings WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  UPDATE public.integration_audit_findings SET
    state = CASE p_action WHEN 'acknowledge' THEN 'acknowledged' WHEN 'resolve' THEN 'resolved'
                          WHEN 'suppress' THEN 'suppressed' ELSE 'open' END,
    acknowledged_by = CASE WHEN p_action = 'acknowledge' THEN public.app_actor() ELSE acknowledged_by END,
    acknowledged_at = CASE WHEN p_action = 'acknowledge' THEN now() ELSE acknowledged_at END,
    resolved_at = CASE WHEN p_action = 'resolve' THEN now() ELSE NULL END,
    suppressed_until = CASE WHEN p_action = 'suppress'
      THEN now() + make_interval(days => least(greatest(coalesce(p_suppress_days, 7), 1), 365)) ELSE NULL END,
    row_version = row_version + 1
   WHERE id = p_id RETURNING * INTO f;
  PERFORM public.ext_audit('integration_auditor_finding_' || p_action, 'integration_audit_finding',
    p_id::text, jsonb_build_object('rule', f.rule, 'subject_id', f.subject_id),
    jsonb_build_object('state', f.state), btrim(p_reason));
  RETURN jsonb_build_object('id', f.id, 'state', f.state, 'row_version', f.row_version);
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_auditor_run(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations edit required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  result := public.integration_auditor_scan('manual');
  PERFORM public.ext_audit('integration_auditor_manual_run', 'integration_audit_run',
    result ->> 'run_id', NULL, result, btrim(p_reason));
  RETURN result;
END $$;


-- AI read scope for integrations (9592 pattern): ai.view + ai_read.integrations.
CREATE OR REPLACE FUNCTION public.ai_read_scopes() RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT coalesce(jsonb_agg(s.scope ORDER BY s.scope), '[]'::jsonb)
  FROM unnest(ARRAY['companies', 'dashboards', 'documents', 'integrations', 'registers', 'reports', 'sites', 'tasks', 'warehouse']) AS s(scope)
  WHERE (public.ai_cfg() ->> 'access') <> 'off'
    AND public.app_has_permission(public.app_actor(), 'ai', 'view')
    AND (public.app_has_permission(public.app_actor(), 'ai_read.' || s.scope, 'view')
         OR public.app_has_permission(public.app_actor(), 'ai_read', 'view'));
$$;

-- Advisory AI context: explicit ai.view + ai_read.integrations scope +
-- admin.integrations view, AI layer enabled, bounded findings only
-- (ids/counts evidence, never payloads or secrets). Refusal is 403.
-- The AI never executes: can_execute=false hard, HITL mandatory; a
-- human applies any proposed action through the finding-action door.
CREATE OR REPLACE FUNCTION public.admin_integration_auditor_ai_context() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.integration_auditor_cfg();
BEGIN
  IF NOT (public.app_actor_is_admin('admin.integrations', 'view')
       OR public.app_actor_is_admin('admin.integrations', 'edit')
       OR public.app_actor_is_admin('admin.settings', 'view')
       OR public.app_actor_is_admin('admin.settings', 'edit')) THEN
    RAISE EXCEPTION 'integrations: admin.integrations view required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT coalesce((cfg -> 'ai' ->> 'enabled')::boolean, false) THEN
    RAISE EXCEPTION 'integration auditor AI layer is disabled in Settings' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.ai_can_read('integrations') THEN
    RAISE EXCEPTION 'ai.view and ai_read.integrations scope required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN jsonb_build_object(
    'can_execute', false, 'hitl_required', true,
    'max_advice_chars', (cfg -> 'ai' ->> 'max_advice_chars')::int,
    'language', cfg -> 'ai' ->> 'language',
    'counts', coalesce((SELECT jsonb_object_agg(state, n) FROM (
        SELECT state, count(*)::int AS n FROM public.integration_audit_findings GROUP BY state) c), '{}'::jsonb),
    'findings', coalesce((SELECT jsonb_agg(row ORDER BY row ->> 'last_seen_at' DESC) FROM (
        SELECT jsonb_build_object('id', f.id, 'rule', f.rule, 'severity', f.severity,
          'subject_type', f.subject_type, 'subject_label', f.subject_label,
          'evidence', f.evidence, 'state', f.state, 'occurrences', f.occurrences,
          'last_seen_at', f.last_seen_at) AS row
        FROM public.integration_audit_findings f
        WHERE f.state IN ('open','acknowledged')
        ORDER BY f.last_seen_at DESC, f.id DESC
        LIMIT (cfg -> 'ai' ->> 'max_findings')::int) s), '[]'::jsonb));
END $$;

CREATE OR REPLACE FUNCTION public.admin_integration_auditor_ai_record(p_advice_chars integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.ai_can_read('integrations') THEN
    RAISE EXCEPTION 'ai.view and ai_read.integrations scope required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_audit('integration_auditor_ai_advice', 'integration_audit_finding', NULL,
    NULL, jsonb_build_object('advice_chars', coalesce(p_advice_chars, 0),
      'can_execute', false, 'hitl_required', true), 'advisory AI explanation requested');
  RETURN jsonb_build_object('recorded', true, 'can_execute', false, 'hitl_required', true);
END $$;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('integration_auditor', 'Integration execution auditor (runs, deliveries, outbox, conflicts, inbound, circuits, credentials)',
   'مدقق تنفيذ التكامل (التشغيلات والتسليمات والصادر والتعارضات والوارد والدوائر والاعتمادات)', 'hourly', true)
ON CONFLICT (code) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('integrations.auditor', 'integrations', 'object', '{"version":1,"enabled":true,"interval_minutes":15,"batch_size":200,"notify_admins":true,"notify_min_severity":"high","auto_resolve":true,"retention_days":180,"rules":{"stuck_run":true,"failed_runs":true,"dead_deliveries":true,"stuck_deliveries":true,"outbox_backlog":true,"open_conflicts":true,"inbound_dead":true,"inbound_rejected":true,"circuit_open":true,"credential_expiry":true,"link_no_success":true},"thresholds":{"stuck_run_minutes":120,"queued_run_minutes":240,"failed_run_count":3,"failed_run_window_hours":24,"dead_delivery_count":1,"dead_window_hours":24,"stuck_delivery_minutes":180,"outbox_oldest_minutes":120,"outbox_backlog_count":1000,"conflict_age_hours":72,"inbound_dead_count":1,"inbound_rejected_count":20,"inbound_window_hours":24,"credential_expiry_days":14,"link_no_success_hours":48},"ai":{"enabled":false,"max_findings":50,"max_advice_chars":4000,"language":"auto"}}'::jsonb, 'admin_save_integration_auditor_settings', '/settings/integrations/auditor', 'Integration execution auditor (INT-EXEC-AUDITOR): rule switches, thresholds, interval, batch size, alert severity and retention. Changed only through admin_save_integration_auditor_settings.', 'integration execution auditor (202701021300): key seeded and declared by this carrier', now(), ARRAY['global'], '{"required_keys":["version","enabled"]}'::jsonb, '{"control":"json","section":"integration/auditor","label_en":"Integration execution auditor","label_ar":"مدقق تنفيذ التكامل","order":112}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/integration/auditor","en":"Execution auditor settings screen","ar":"شاشة إعدادات مدقق التنفيذ"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;
    $reg$;
  END IF;
END $$;

-- Data reset: findings and audit runs are journals (LOG), like the
-- connector health events; configuration stays in settings (KEEP).
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''integration_audit_findings''' IN def) = 0
     AND position('''mail_outbox'', ' IN def) > 0 THEN
    def := replace(def, '''mail_outbox'', ',
      '''mail_outbox'', ''integration_audit_findings'', ''integration_audit_runs'', ');
    EXECUTE def;
  END IF;
END $$;

REVOKE ALL ON FUNCTION public.integration_auditor_cfg() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.integration_auditor_severity_rank(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.integration_auditor_scan(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.integration_auditor_tick() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_integration_auditor_overview(text,text,integer,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_save_integration_auditor_settings(jsonb,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_integration_auditor_finding_action(uuid,text,text,integer) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_integration_auditor_run(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_integration_auditor_ai_context() FROM PUBLIC;
REVOKE ALL ON FUNCTION public.admin_integration_auditor_ai_record(integer) FROM PUBLIC;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'integration_auditor_tick()',
    'admin_integration_auditor_overview(text,text,integer,text)',
    'admin_save_integration_auditor_settings(jsonb,text,integer)',
    'admin_integration_auditor_finding_action(uuid,text,text,integer)',
    'admin_integration_auditor_run(text)',
    'admin_integration_auditor_ai_context()',
    'admin_integration_auditor_ai_record(integer)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
SELECT 'integration_auditor_applied', 'setting', 'integrations.auditor',
  jsonb_build_object('migration', '202701021300', 'item', 'INT-EXEC-AUDITOR'),
  'Migration 202701021300: integration execution auditor over the existing integration engines.'
WHERE NOT EXISTS (SELECT 1 FROM public.audit_log WHERE action = 'integration_auditor_applied');
