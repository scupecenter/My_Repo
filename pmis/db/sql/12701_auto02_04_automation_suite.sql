-- 12701_auto02_04_automation_suite: AUTO-02 predictive SLA alerts, AUTO-03 zero-touch compliance
-- packs, AUTO-04 nightly PMIS/ERP/Jira reconciliation (2026-12-23).
-- Mirror: db/sql/12701_auto02_04_automation_suite.sql (kept byte-identical).
-- Additive only. Reuses register_records (permit_to_work / ehs_certificates / ppe_issues /
-- warranty_dlp), pmo_stage_gate_decisions, steering_decisions/votes, audit_log and reg_notify.
-- No new permission, role or settings-registry key: settings live in automation_suite_settings,
-- guarded by the existing admin.settings admin right; reads need admin.settings view or a job actor.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.automation_suite_settings (
  id integer PRIMARY KEY CHECK (id = 1),
  config jsonb NOT NULL DEFAULT '{}'::jsonb,
  jira_secret_enc text,
  version integer NOT NULL DEFAULT 1,
  updated_by uuid REFERENCES public.users (id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO public.automation_suite_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.auto_gate_watches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_key text NOT NULL CHECK (char_length(btrim(gate_key)) BETWEEN 1 AND 80),
  subject_id text NOT NULL CHECK (char_length(btrim(subject_id)) BETWEEN 1 AND 200),
  title text NOT NULL CHECK (char_length(btrim(title)) BETWEEN 1 AND 300),
  due_at timestamptz NOT NULL,
  approver_id uuid REFERENCES public.users (id),
  created_by uuid REFERENCES public.users (id),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (gate_key, subject_id, due_at)
);

CREATE TABLE IF NOT EXISTS public.auto_sla_alerts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  source_kind text NOT NULL CHECK (source_kind IN ('ptw', 'hse_certificate', 'ppe_inspection', 'dlp_warranty', 'pmo_gate')),
  source_id text NOT NULL,
  title text NOT NULL,
  expires_at timestamptz NOT NULL,
  lead_hours integer NOT NULL CHECK (lead_hours BETWEEN 1 AND 8760),
  dedupe_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'dismissed', 'expired')),
  approver_id uuid REFERENCES public.users (id),
  approval_nonce text NOT NULL,
  channels jsonb NOT NULL DEFAULT '{}'::jsonb,
  approved_by uuid REFERENCES public.users (id),
  approved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS auto_sla_alerts_status ON public.auto_sla_alerts (status, expires_at);

CREATE TABLE IF NOT EXISTS public.auto_compliance_packs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger_kind text NOT NULL CHECK (trigger_kind IN ('committee', 'stage_gate', 'project_closure')),
  trigger_id text NOT NULL,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready', 'failed')),
  manifest jsonb NOT NULL DEFAULT '{}'::jsonb,
  pdf bytea,
  sha256 text CHECK (sha256 IS NULL OR sha256 ~ '^[0-9a-f]{64}$'),
  signature text,
  signer text,
  error text,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (trigger_kind, trigger_id)
);
CREATE INDEX IF NOT EXISTS auto_compliance_packs_status ON public.auto_compliance_packs (status, created_at);

CREATE TABLE IF NOT EXISTS public.auto_reconciliation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  status text NOT NULL DEFAULT 'running' CHECK (status IN ('running', 'clean', 'differences', 'failed')),
  diff_count integer NOT NULL DEFAULT 0,
  report jsonb NOT NULL DEFAULT '{}'::jsonb,
  notified boolean NOT NULL DEFAULT false,
  error text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);

-- Guard helpers: a signed job (no person) or an admin.settings holder; writers need edit + reason.
CREATE OR REPLACE FUNCTION public.auto_suite_can_read() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT public.app_actor() IS NULL
      OR public.app_actor_is_admin('admin.settings', 'view')
      OR public.app_actor_is_admin('admin.settings', 'edit')
      OR public.app_user_is_system_admin(public.app_actor()) $$;

CREATE OR REPLACE FUNCTION public.auto_suite_settings_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.automation_suite_settings%ROWTYPE;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO r FROM public.automation_suite_settings WHERE id = 1;
  RETURN jsonb_build_object('config', r.config, 'version', r.version,
    'has_jira_token', r.jira_secret_enc IS NOT NULL, 'updated_at', r.updated_at);
END $$;

-- Internal: the sealed Jira token for the service layer only (never returned by a read door).
CREATE OR REPLACE FUNCTION public.auto_suite_jira_secret() RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE WHEN public.auto_suite_can_read()
    THEN (SELECT jira_secret_enc FROM public.automation_suite_settings WHERE id = 1) END $$;

CREATE OR REPLACE FUNCTION public.auto_suite_settings_save(p_config jsonb, p_jira_secret_enc text, p_clear_jira boolean, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.automation_suite_settings%ROWTYPE;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO r FROM public.automation_suite_settings WHERE id = 1 FOR UPDATE;
  IF p_version IS NOT NULL AND p_version <> r.version THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The settings changed since you read them. Reload and try again.'));
  END IF;
  UPDATE public.automation_suite_settings SET
    config = coalesce(p_config, '{}'::jsonb),
    jira_secret_enc = CASE WHEN p_clear_jira THEN NULL WHEN p_jira_secret_enc IS NOT NULL THEN p_jira_secret_enc ELSE jira_secret_enc END,
    version = version + 1, updated_by = public.app_actor(), updated_at = now()
  WHERE id = 1;
  PERFORM public.log_audit_write('automation_suite_settings_update', 'automation_suite', '1',
    jsonb_build_object('version', r.version), jsonb_build_object('version', r.version + 1, 'config', p_config), btrim(p_reason));
  RETURN public.auto_suite_settings_json();
END $$;

CREATE OR REPLACE FUNCTION public.auto_gate_watch_save(p_gate text, p_subject text, p_title text, p_due timestamptz, p_approver uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.auto_gate_watches (gate_key, subject_id, title, due_at, approver_id, created_by)
  VALUES (btrim(p_gate), btrim(p_subject), btrim(p_title), p_due, p_approver, public.app_actor())
  ON CONFLICT (gate_key, subject_id, due_at) DO UPDATE SET title = EXCLUDED.title, approver_id = EXCLUDED.approver_id
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('auto_gate_watch_save', 'auto_gate_watch', nid::text, NULL,
    jsonb_build_object('gate_key', p_gate, 'subject_id', p_subject, 'due_at', p_due), btrim(p_reason));
  RETURN jsonb_build_object('id', nid, 'gate_key', p_gate, 'subject_id', p_subject, 'due_at', p_due);
END $$;

-- AUTO-02 candidates: latest register versions + gate watches + held/recycled gates.
CREATE OR REPLACE FUNCTION public.auto_sla_candidates(p_max_lead_hours integer, p_gate_sla_days integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  WITH latest AS (
    SELECT DISTINCT ON (r.entity_id) r.id, r.entity_id, r.register_key, r.state, r.data
      FROM public.register_records r
     WHERE r.register_key IN ('permit_to_work', 'ehs_certificates', 'ppe_issues', 'warranty_dlp')
     ORDER BY r.entity_id, r.version_no DESC, r.created_at DESC, r.id DESC
  ), cand AS (
    SELECT 'ptw' AS kind, id::text AS source_id,
           coalesce(nullif(data ->> 'ptw_no', ''), 'Permit to Work') AS title,
           (data ->> 'valid_to')::date::timestamptz AS expires_at,
           CASE WHEN (data ->> 'approver') ~ '^[0-9a-f-]{36}$' THEN (data ->> 'approver')::uuid END AS approver_id
      FROM latest WHERE register_key = 'permit_to_work' AND state <> 'voided'
       AND coalesce(data ->> 'status', '') IN ('Approved', 'Active')
       AND (data ->> 'valid_to') ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'hse_certificate', id::text,
           coalesce(nullif(data ->> 'certificate_no', ''), nullif(data ->> 'name', ''), 'HSE certificate'),
           (data ->> 'expiry_date')::date::timestamptz, NULL
      FROM latest WHERE register_key = 'ehs_certificates' AND state <> 'voided'
       AND (data ->> 'expiry_date') ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'ppe_inspection', id::text,
           coalesce(nullif(data ->> 'ppe_type', ''), 'PPE inspection'),
           (data ->> 'inspection_due')::date::timestamptz, NULL
      FROM latest WHERE register_key = 'ppe_issues' AND state <> 'voided'
       AND coalesce(data ->> 'condition', '') <> 'Returned'
       AND (data ->> 'inspection_due') ~ '^\d{4}-\d{2}-\d{2}$'
    UNION ALL
    SELECT 'dlp_warranty', id::text,
           coalesce(nullif(data ->> 'serial_no', ''), 'Warranty / DLP'),
           CASE WHEN (data ->> 'end_date') ~ '^\d{4}-\d{2}-\d{2}$' THEN (data ->> 'end_date')::date::timestamptz
                WHEN (data ->> 'start_date') ~ '^\d{4}-\d{2}-\d{2}$' AND (data ->> 'months') ~ '^\d+$'
                THEN ((data ->> 'start_date')::date + ((data ->> 'months')::int || ' months')::interval)::timestamptz END,
           NULL
      FROM latest WHERE register_key = 'warranty_dlp' AND state <> 'voided'
       AND coalesce(data ->> 'claim_status', '') <> 'Resolved'
    UNION ALL
    SELECT 'pmo_gate', id::text, title, due_at, approver_id FROM public.auto_gate_watches
    UNION ALL
    SELECT 'pmo_gate', d.id::text,
           'PMO gate ' || d.gate_key || ' (' || d.decision || ')',
           d.decided_at + (greatest(p_gate_sla_days, 1) || ' days')::interval, d.decided_by
      FROM public.pmo_stage_gate_decisions d
     WHERE d.decision IN ('hold', 'recycle')
       AND d.id = (SELECT x.id FROM public.pmo_stage_gate_decisions x
                    WHERE x.gate_key = d.gate_key AND x.subject_kind = d.subject_kind AND x.subject_id = d.subject_id
                    ORDER BY x.decided_at DESC, x.round DESC LIMIT 1)
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'source_kind', kind, 'source_id', source_id, 'title', title,
      'expires_at', expires_at, 'approver_id', approver_id,
      'hours_left', round((extract(epoch FROM (expires_at - now())) / 3600)::numeric, 2))
    ORDER BY expires_at), '[]'::jsonb)
    INTO rows FROM cand
   WHERE expires_at IS NOT NULL
     AND expires_at > now() - interval '1 hour'
     AND expires_at <= now() + (greatest(p_max_lead_hours, 1) || ' hours')::interval;
  RETURN jsonb_build_object('candidates', rows);
END $$;

CREATE OR REPLACE FUNCTION public.auto_sla_alert_record(p_kind text, p_source text, p_title text, p_expires timestamptz,
  p_lead integer, p_dedupe text, p_approver uuid, p_nonce text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.auto_sla_alerts (source_kind, source_id, title, expires_at, lead_hours, dedupe_key, approver_id, approval_nonce)
  VALUES (p_kind, p_source, p_title, p_expires, p_lead, p_dedupe, p_approver, p_nonce)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO nid;
  IF nid IS NULL THEN RETURN jsonb_build_object('created', false); END IF;
  IF p_approver IS NOT NULL AND p_source ~ '^[0-9a-f-]{36}$' THEN
    BEGIN
      PERFORM public.reg_notify(p_approver, 'sla_predictive_alert',
        'Expiry approaching: ' || p_title,
        p_title || ' expires at ' || p_expires::text || ' (within ' || p_lead || ' hours). One-tap approval is in the alert link.',
        p_source::uuid);
    EXCEPTION WHEN OTHERS THEN NULL; -- in-app notice is best-effort; channels carry the alert
    END;
  END IF;
  PERFORM public.log_audit_write('auto_sla_alert_created', 'auto_sla_alert', nid::text, NULL,
    jsonb_build_object('source_kind', p_kind, 'source_id', p_source, 'lead_hours', p_lead, 'expires_at', p_expires), NULL);
  RETURN jsonb_build_object('created', true, 'id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.auto_sla_alert_channels(p_id uuid, p_channels jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.auto_sla_alerts SET channels = coalesce(p_channels, '{}'::jsonb) WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'channels', p_channels);
END $$;

CREATE OR REPLACE FUNCTION public.auto_sla_alerts_json(p_status text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(a) - 'approval_nonce' ORDER BY a.expires_at), '[]'::jsonb) INTO rows
    FROM (SELECT * FROM public.auto_sla_alerts
           WHERE (p_status IS NULL OR status = p_status) ORDER BY expires_at LIMIT 200) a;
  RETURN jsonb_build_object('alerts', rows);
END $$;

-- One-tap approval consume: signed token checked in the service; here the nonce is single-use,
-- the approver (when named) must be the actor, and the transition is audited.
CREATE OR REPLACE FUNCTION public.auto_sla_alert_approve(p_id uuid, p_nonce text, p_action text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a public.auto_sla_alerts%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO a FROM public.auto_sla_alerts WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR a.approval_nonce <> p_nonce THEN PERFORM public.wf_err('not_found'); END IF;
  IF a.status <> 'pending' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This alert was already decided.'));
  END IF;
  IF a.approver_id IS NOT NULL AND a.approver_id <> public.app_actor()
     AND NOT public.app_user_is_system_admin(public.app_actor()) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the named approver may decide this alert.'));
  END IF;
  UPDATE public.auto_sla_alerts SET status = CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'approved' END,
    approved_by = public.app_actor(), approved_at = now() WHERE id = p_id;
  PERFORM public.log_audit_write('auto_sla_alert_' || CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'approved' END,
    'auto_sla_alert', p_id::text, jsonb_build_object('status', a.status),
    jsonb_build_object('status', CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'approved' END), NULL);
  RETURN jsonb_build_object('id', p_id, 'status', CASE WHEN p_action = 'dismiss' THEN 'dismissed' ELSE 'approved' END);
END $$;

-- AUTO-03: discover new committee / stage-gate / closure decisions and queue a pack for each.
CREATE OR REPLACE FUNCTION public.auto_compliance_discover() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0; c integer;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.auto_compliance_packs (trigger_kind, trigger_id, title, manifest)
  SELECT 'committee', d.id::text, 'Steering committee decision ' || coalesce(d.decision_ref, d.id::text),
    jsonb_build_object('decision', to_jsonb(d) - 'trust_event',
      'attendance', coalesce((SELECT jsonb_agg(to_jsonb(v) ORDER BY v.created_at) FROM public.steering_votes v WHERE v.submission_id = d.submission_id), '[]'::jsonb),
      'approval_chain', coalesce((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at) FROM public.steering_reviews r WHERE r.submission_id = d.submission_id), '[]'::jsonb),
      'minutes', d.minutes_text,
      'audit', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'entity_type', a.entity_type, 'entity_id', a.entity_id, 'at', a.at) ORDER BY a.id)
                           FROM (SELECT * FROM public.audit_log WHERE entity_id IN (d.id::text, d.submission_id::text) ORDER BY id LIMIT 200) a), '[]'::jsonb))
    FROM public.steering_decisions d
  ON CONFLICT (trigger_kind, trigger_id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  INSERT INTO public.auto_compliance_packs (trigger_kind, trigger_id, title, manifest)
  SELECT CASE WHEN d.gate_key = 'closure' AND d.decision = 'go' THEN 'project_closure' ELSE 'stage_gate' END,
    d.id::text, 'PMO stage gate ' || d.gate_key || ': ' || d.decision,
    jsonb_build_object('decision', to_jsonb(d),
      'attendance', jsonb_build_array(jsonb_build_object('decided_by', d.decided_by, 'decided_at', d.decided_at)),
      'approval_chain', coalesce((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.round) FROM public.pmo_stage_gate_decisions x
                                    WHERE x.gate_key = d.gate_key AND x.subject_kind = d.subject_kind AND x.subject_id = d.subject_id), '[]'::jsonb),
      'minutes', d.note,
      'audit', coalesce((SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'entity_type', a.entity_type, 'entity_id', a.entity_id, 'at', a.at) ORDER BY a.id)
                           FROM (SELECT * FROM public.audit_log WHERE entity_id = d.id::text ORDER BY id LIMIT 200) a), '[]'::jsonb))
    FROM public.pmo_stage_gate_decisions d
  ON CONFLICT (trigger_kind, trigger_id) DO NOTHING;
  GET DIAGNOSTICS c = ROW_COUNT; n := n + c;
  RETURN jsonb_build_object('discovered', n);
END $$;

CREATE OR REPLACE FUNCTION public.auto_compliance_pending(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'trigger_kind', p.trigger_kind,
      'trigger_id', p.trigger_id, 'title', p.title, 'manifest', p.manifest) ORDER BY p.created_at), '[]'::jsonb)
    INTO rows FROM (SELECT * FROM public.auto_compliance_packs WHERE status = 'pending'
                     ORDER BY created_at LIMIT greatest(least(p_limit, 50), 1)) p;
  RETURN jsonb_build_object('packs', rows);
END $$;

CREATE OR REPLACE FUNCTION public.auto_compliance_complete(p_id uuid, p_pdf_base64 text, p_sha text, p_signature text, p_signer text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.auto_compliance_packs SET status = 'ready', pdf = decode(p_pdf_base64, 'base64'),
    sha256 = p_sha, signature = p_signature, signer = p_signer, error = NULL, archived_at = now()
   WHERE id = p_id AND status = 'pending';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.log_audit_write('auto_compliance_pack_archived', 'auto_compliance_pack', p_id::text, NULL,
    jsonb_build_object('sha256', p_sha, 'signer', p_signer), NULL);
  RETURN jsonb_build_object('id', p_id, 'status', 'ready', 'sha256', p_sha);
END $$;

CREATE OR REPLACE FUNCTION public.auto_compliance_fail(p_id uuid, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.auto_compliance_packs SET status = 'failed', error = left(coalesce(p_error, 'failed'), 500) WHERE id = p_id;
  RETURN jsonb_build_object('id', p_id, 'status', 'failed');
END $$;

CREATE OR REPLACE FUNCTION public.auto_compliance_packs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'trigger_kind', p.trigger_kind, 'trigger_id', p.trigger_id,
      'title', p.title, 'status', p.status, 'sha256', p.sha256, 'signature', p.signature, 'signer', p.signer,
      'error', p.error, 'archived_at', p.archived_at, 'created_at', p.created_at) ORDER BY p.created_at DESC), '[]'::jsonb)
    INTO rows FROM (SELECT * FROM public.auto_compliance_packs ORDER BY created_at DESC LIMIT 200) p;
  RETURN jsonb_build_object('packs', rows);
END $$;

CREATE OR REPLACE FUNCTION public.auto_compliance_pdf(p_id uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE p public.auto_compliance_packs%ROWTYPE;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT * INTO p FROM public.auto_compliance_packs WHERE id = p_id;
  IF NOT FOUND OR p.pdf IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p.id, 'title', p.title, 'sha256', p.sha256,
    'pdf_base64', encode(p.pdf, 'base64'));
END $$;

-- AUTO-04 PMIS snapshot: latest register records with their external keys.
CREATE OR REPLACE FUNCTION public.auto_pmis_snapshot(p_jira_field text, p_erp_field text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  WITH latest AS (
    SELECT DISTINCT ON (r.entity_id) r.id, r.entity_id, r.register_key, r.state, r.data, r.created_at
      FROM public.register_records r ORDER BY r.entity_id, r.version_no DESC, r.created_at DESC, r.id DESC
  )
  SELECT coalesce(jsonb_agg(jsonb_build_object(
      'key', register_key || ':' || entity_id::text, 'register_key', register_key,
      'status', state, 'updated_at', created_at,
      'jira_key', nullif(data ->> p_jira_field, ''), 'erp_ref', nullif(data ->> p_erp_field, ''))
    ORDER BY register_key, entity_id), '[]'::jsonb)
    INTO rows FROM (SELECT * FROM latest WHERE state <> 'voided' LIMIT 5000) l;
  RETURN jsonb_build_object('items', rows, 'count', jsonb_array_length(rows));
END $$;

CREATE OR REPLACE FUNCTION public.auto_reconciliation_record(p_status text, p_diff integer, p_report jsonb, p_notified boolean, p_error text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  INSERT INTO public.auto_reconciliation_runs (status, diff_count, report, notified, error, finished_at)
  VALUES (p_status, greatest(p_diff, 0), coalesce(p_report, '{}'::jsonb), coalesce(p_notified, false), p_error, now())
  RETURNING id INTO nid;
  PERFORM public.log_audit_write('auto_reconciliation_run', 'auto_reconciliation_run', nid::text, NULL,
    jsonb_build_object('status', p_status, 'diff_count', p_diff, 'notified', p_notified), NULL);
  RETURN jsonb_build_object('id', nid, 'status', p_status, 'diff_count', p_diff, 'notified', p_notified);
END $$;

CREATE OR REPLACE FUNCTION public.auto_reconciliation_runs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT coalesce(jsonb_agg(to_jsonb(r) ORDER BY r.started_at DESC), '[]'::jsonb) INTO rows
    FROM (SELECT * FROM public.auto_reconciliation_runs ORDER BY started_at DESC LIMIT 100) r;
  RETURN jsonb_build_object('runs', rows);
END $$;


-- Channel queue: scheduler-safe outbound rows in the EXISTING Teams/Slack message
-- tables. Teams rows drain through the existing teams_dispatch scheduler; Slack
-- rows drain through slack_queued/slack_message_mark_job below. Manual admin
-- notify doors stay untouched.
CREATE OR REPLACE FUNCTION public.auto_channel_queue(p_channel text, p_title text, p_text text, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE nid uuid;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  IF p_channel = 'teams' THEN
    INSERT INTO public.teams_messages (direction, channel, entity_type, local_id, event_type, title, text, dedup_key, payload)
    VALUES ('outbound', 'automation-suite', 'document', 'automation-suite', 'sla_breach',
      left(p_title, 300), left(p_text, 2000), p_dedupe, '{}'::jsonb)
    ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO nid;
  ELSIF p_channel = 'slack' THEN
    INSERT INTO public.slack_messages (direction, channel, entity_type, local_id, event_type, title, text, dedup_key, payload)
    VALUES ('outbound', 'automation-suite', 'document', 'automation-suite', 'sla_breach',
      left(p_title, 300), left(p_text, 2000), p_dedupe, '{}'::jsonb)
    ON CONFLICT (dedup_key) DO NOTHING RETURNING id INTO nid;
  ELSE
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'teams or slack.'));
  END IF;
  RETURN jsonb_build_object('queued', nid IS NOT NULL, 'id', nid);
END $$;

CREATE OR REPLACE FUNCTION public.slack_queued(p_limit integer) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rows jsonb;
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', m.id, 'title', m.title, 'text', m.text,
      'event_type', m.event_type) ORDER BY m.created_at), '[]'::jsonb)
    INTO rows FROM (SELECT * FROM public.slack_messages
                     WHERE direction = 'outbound' AND status = 'queued'
                     ORDER BY created_at LIMIT greatest(least(p_limit, 100), 1)) m;
  RETURN jsonb_build_object('messages', rows);
END $$;

CREATE OR REPLACE FUNCTION public.slack_message_mark_job(p_id uuid, p_status text, p_detail text, p_external text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT public.auto_suite_can_read() THEN PERFORM public.wf_err('action_forbidden'); END IF;
  UPDATE public.slack_messages SET status = CASE WHEN p_status = 'sent' THEN 'sent' ELSE 'failed' END,
    external_id = coalesce(p_external, external_id)
   WHERE id = p_id AND direction = 'outbound';
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('id', p_id, 'status', p_status, 'detail', p_detail);
END $$;

DO $$
DECLARE t text; f text; roles text;
BEGIN
  -- Role list built from pg_roles (as in 12526): at this lexicographic point
  -- only some sham_*/pmis_* roles exist, and CREATE POLICY naming a missing
  -- role fails the fresh-database gate.
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION 'no application/owner role exists; refusing to create RLS policies without a TO clause';
  END IF;
  FOREACH t IN ARRAY ARRAY['automation_suite_settings', 'auto_gate_watches', 'auto_sla_alerts',
                           'auto_compliance_packs', 'auto_reconciliation_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_seed_write ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL TO %s USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t, roles);
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    -- keep-classified tables: the reset role needs SELECT + UPDATE (data_reset_core check).
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN
      EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO sham_reset_owner', t);
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY[
    'auto_suite_can_read()', 'auto_suite_settings_json()', 'auto_suite_jira_secret()',
    'auto_suite_settings_save(jsonb,text,boolean,integer,text)',
    'auto_gate_watch_save(text,text,text,timestamptz,uuid,text)',
    'auto_sla_candidates(integer,integer)',
    'auto_sla_alert_record(text,text,text,timestamptz,integer,text,uuid,text)',
    'auto_sla_alert_channels(uuid,jsonb)', 'auto_sla_alerts_json(text)',
    'auto_sla_alert_approve(uuid,text,text)',
    'auto_compliance_discover()', 'auto_compliance_pending(integer)',
    'auto_compliance_complete(uuid,text,text,text,text)', 'auto_compliance_fail(uuid,text)',
    'auto_compliance_packs_json()', 'auto_compliance_pdf(uuid)',
    'auto_pmis_snapshot(text,text)',
    'auto_reconciliation_record(text,integer,jsonb,boolean,text)', 'auto_reconciliation_runs_json()',
    'auto_channel_queue(text,text,text,text)', 'slack_queued(integer)', 'slack_message_mark_job(uuid,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: settings/alerts/packs/runs are configuration and evidence (KEEP).
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''auto_sla_alerts''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor ||
      ', (''automation_suite_settings'', ''keep'', NULL, ''''''{}''''::text[]''), (''auto_gate_watches'', ''keep'', NULL, ''''''{}''''::text[]''), (''auto_sla_alerts'', ''keep'', NULL, ''''''{}''''::text[]''), (''auto_compliance_packs'', ''keep'', NULL, ''''''{}''''::text[]''), (''auto_reconciliation_runs'', ''keep'', NULL, ''''''{}''''::text[]'')');
  END IF;
END $$;
