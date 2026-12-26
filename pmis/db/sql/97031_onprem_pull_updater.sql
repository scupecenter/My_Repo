-- 97031_onprem_pull_updater: On-Prem Pull Updater (items 118-123, decision 559).
-- Mirror: db/sql/97031_onprem_pull_updater.sql (kept byte-identical).
-- A host service OUTSIDE the API (tools/updater) pulls a signed manifest and
-- package from updater.feed_url, or imports one air-gapped bundle file; both
-- paths verify Ed25519 + SHA-256 and refuse older versions (anti-rollback).
-- This migration adds only the record: updater_runs (one row per check,
-- approval, import and host-reported apply), updater_events (the Outbox the
-- Automation Tower consumes; no private cron), the updater.* settings-engine
-- keys (sensitive ones off/empty by default) and definer doors. Additive,
-- SAFE TO REPEAT. 97031 sorts after 9640 (settings engine) and before the
-- 9997 RLS policy sweep / 9998 definer patch, so those stay final.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.updater_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL CHECK (kind IN ('check','approve','import','apply','rollback')),
  state text NOT NULL CHECK (state IN ('available','awaiting_approval','approved','started','succeeded','failed','rolled_back','refused')),
  from_version text,
  to_version text NOT NULL,
  source text NOT NULL DEFAULT 'pull' CHECK (source IN ('pull','airgapped','host_report')),
  detail text,
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz
);
CREATE INDEX IF NOT EXISTS updater_runs_created ON public.updater_runs (created_at DESC);

CREATE TABLE IF NOT EXISTS public.updater_events (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  event text NOT NULL CHECK (event IN ('updater.available','updater.started','updater.succeeded','updater.failed','updater.rolled_back')),
  run_id uuid REFERENCES public.updater_runs(id),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  dedupe_key text NOT NULL UNIQUE,
  occurred_at timestamptz NOT NULL DEFAULT now(),
  processed_at timestamptz,
  attempts int NOT NULL DEFAULT 0,
  last_error text
);
CREATE INDEX IF NOT EXISTS updater_events_due ON public.updater_events (id) WHERE processed_at IS NULL;

ALTER TABLE public.updater_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.updater_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.updater_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.updater_events FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.updater_runs, public.updater_events TO pmis_definer;
GRANT SELECT, UPDATE, DELETE ON public.updater_runs, public.updater_events TO pmis_reset_owner;
REVOKE ALL ON public.updater_runs, public.updater_events FROM PUBLIC;
-- Dual revoke (SWEEP-3490): app_grants.sql grants sham_app directly, so both app roles are
-- named together; whichever of sham_app/pmis_app exists on this install is revoked.
DO $$ DECLARE app_roles text; BEGIN
  SELECT string_agg(quote_ident(rolname), ', ') INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF app_roles IS NOT NULL THEN
    EXECUTE 'REVOKE ALL ON public.updater_runs, public.updater_events FROM ' || app_roles;
  END IF;
END $$;

INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('updater.mode', '"off"'::jsonb, 'Pull updater mode: off, check_only, manual_approve or auto_in_window. Off by default; nothing is pulled or applied while off.', now()),
  ('updater.feed_url', '""'::jsonb, 'HTTPS URL of the signed update manifest the host updater pulls from. Empty by default.', now()),
  ('updater.maintenance_window', '{"days":[],"start":"01:00","end":"05:00"}'::jsonb, 'Maintenance window for auto_in_window mode (host local time).', now()),
  ('updater.require_backup', 'true'::jsonb, 'A full backup is taken before any update change; a failed backup stops the update.', now()),
  ('updater.allow_airgapped_import', 'false'::jsonb, 'Allow importing one signed air-gapped bundle file with the same verification as the pull path. Off by default.', now()),
  ('updater.signing_public_key', '""'::jsonb, 'Ed25519 public key (PEM) that must verify every update manifest. Empty refuses every package.', now()),
  ('updater.current_version', '""'::jsonb, 'Installed version reported by the host updater; anti-rollback compares against it.', now()),
  ('updater.approved_version', '""'::jsonb, 'Version the customer admin approved in manual_approve mode.', now()),
  ('updater.report_token_hash', '""'::jsonb, 'SHA-256 hash of the host updater report token. The token itself is never stored.', now()),
  ('updater.channel', '"stable"'::jsonb, 'Update channel the host pulls from; a manifest for another channel is refused.', now()),
  ('updater.auto_rollback', 'true'::jsonb, 'Restore the pre-update backup automatically when the new version is unhealthy.', now()),
  ('updater.health_url', '""'::jsonb, 'Health endpoint the host requires after switching to the new version.', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('updater.mode', 'updater', 'text', '"off"'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Pull updater mode: off, check_only, manual_approve or auto_in_window. Off by default; nothing is pulled or applied while off.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.mode","label_ar":"updater.mode"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.feed_url', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'HTTPS URL of the signed update manifest the host updater pulls from. Empty by default.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.feed_url","label_ar":"updater.feed_url"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.maintenance_window', 'updater', 'object', '{"days":[],"start":"01:00","end":"05:00"}'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Maintenance window for auto_in_window mode (host local time).', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"object","section":"data/updater","label_en":"updater.maintenance_window","label_ar":"updater.maintenance_window"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.require_backup', 'updater', 'bool', 'true'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'A full backup is taken before any update change; a failed backup stops the update.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"data/updater","label_en":"updater.require_backup","label_ar":"updater.require_backup"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.allow_airgapped_import', 'updater', 'bool', 'false'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Allow importing one signed air-gapped bundle file with the same verification as the pull path.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"data/updater","label_en":"updater.allow_airgapped_import","label_ar":"updater.allow_airgapped_import"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.signing_public_key', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Ed25519 public key (PEM) that must verify every update manifest. Empty refuses every package.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.signing_public_key","label_ar":"updater.signing_public_key"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.current_version', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Installed version reported by the host updater; anti-rollback compares against it.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.current_version","label_ar":"updater.current_version"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.approved_version', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Version the customer admin approved in manual_approve mode.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.approved_version","label_ar":"updater.approved_version"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb),
  ('updater.report_token_hash', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'SHA-256 hash of the host updater report token. The token itself is never stored.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.report_token_hash","label_ar":"updater.report_token_hash"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb)
  ,('updater.channel', 'updater', 'text', '"stable"'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Update channel the host pulls from; a manifest for another channel is refused.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.channel","label_ar":"updater.channel"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb)
  ,('updater.auto_rollback', 'updater', 'bool', 'true'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Restore the pre-update backup automatically when the new version is unhealthy.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"bool","section":"data/updater","label_en":"updater.auto_rollback","label_ar":"updater.auto_rollback"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb)
  ,('updater.health_url', 'updater', 'text', '""'::jsonb, 'admin_save_setting', '/admin/settings/data/updater', 'Health endpoint the host requires after switching to the new version.', 'settings registry updater key (97031)', now(), ARRAY['global'], '{}'::jsonb, '{"control":"text","section":"data/updater","label_en":"updater.health_url","label_ar":"updater.health_url"}'::jsonb, '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb, '[{"surface":"web","route":"/admin/settings/data/updater","en":"On-prem pull updater","ar":"التحديث عن بُعد"},{"surface":"api","route":"updater","en":"Host updater report and approval","ar":"تقرير واعتماد المحدّث"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- One Outbox row + the Automation Tower intake (guarded: absent intake never fails the write).
CREATE OR REPLACE FUNCTION public.updater_emit(p_event text, p_run uuid, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_dedupe text := p_event || ':' || coalesce(p_run::text, '-') || ':' || md5(coalesce(p_payload, '{}'::jsonb)::text); -- deterministic dedup: no timestamp; the same event for the same run with the same payload is one Outbox row
  v_id bigint;
BEGIN
  INSERT INTO public.updater_events (event, run_id, payload, dedupe_key) VALUES (p_event, p_run, coalesce(p_payload, '{}'::jsonb), v_dedupe)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING id INTO v_id;
  -- Deliver to the one Automation intake now (correct jsonb-subject signature;
  -- event codes are underscore form there); success marks the Outbox row
  -- processed, failure leaves it for updater_events_consume to retry.
  IF v_id IS NOT NULL AND to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    BEGIN
      PERFORM public.automation_emit_event('updater', replace(p_event, '.', '_'),
        coalesce(p_payload, '{}'::jsonb) || jsonb_build_object('run_id', p_run, 'event', p_event), v_dedupe);
      UPDATE public.updater_events SET processed_at = now(), attempts = attempts + 1 WHERE id = v_id AND processed_at IS NULL;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.updater_events SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = v_id;
    END;
  END IF;
END $$;

-- Outbox consumer: retry unprocessed updater_events into the Automation
-- intake and stamp processed_at only on success. Called opportunistically by
-- the API on admin state read (host reports may carry no actor); no cron.
CREATE OR REPLACE FUNCTION public.updater_events_consume(p_limit int) RETURNS int
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r record; n int := 0;
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN 0; END IF;
  FOR r IN SELECT * FROM public.updater_events WHERE processed_at IS NULL ORDER BY id
           LIMIT least(greatest(coalesce(p_limit, 100), 1), 500) FOR UPDATE SKIP LOCKED LOOP
    BEGIN
      PERFORM public.automation_emit_event('updater', replace(r.event, '.', '_'),
        r.payload || jsonb_build_object('run_id', r.run_id, 'event', r.event), r.dedupe_key);
      UPDATE public.updater_events SET processed_at = now(), attempts = attempts + 1, last_error = NULL WHERE id = r.id AND processed_at IS NULL;
      n := n + 1;
    EXCEPTION WHEN OTHERS THEN
      UPDATE public.updater_events SET attempts = attempts + 1, last_error = left(SQLERRM, 500) WHERE id = r.id;
    END;
  END LOOP;
  RETURN n;
END $$;

-- Record one run. A signed-in System Admin (approval/import in the API) or the
-- host report door (the API verified the report token hash first and calls
-- under the updater_report job context, read through the signed-context
-- accessor app_ctx_get('job_name') — app_begin stores the job in app.ctx,
-- never in an app.job_name GUC) — nobody else.
CREATE OR REPLACE FUNCTION public.updater_record(p_kind text, p_state text, p_from text, p_to text, p_source text, p_detail text, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_id uuid; v_event text;
BEGIN
  IF NOT (coalesce(public.app_actor_is_system_admin(), false) OR (public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = 'updater_report')) THEN -- no-actor only under the updater_report job context, set by the API after verifying the report token hash; a bare no-actor call is refused
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin or the host updater records update runs.'));
  END IF;
  IF p_kind NOT IN ('check','approve','import','apply','rollback') OR p_state NOT IN ('available','awaiting_approval','approved','started','succeeded','failed','rolled_back','refused') THEN
    PERFORM public.wfe_err1('/state', 'invalid', 'Unknown updater run kind or state.');
  END IF;
  INSERT INTO public.updater_runs (kind, state, from_version, to_version, source, detail, actor_id, finished_at)
  VALUES (p_kind, p_state, p_from, p_to, coalesce(p_source, 'pull'), left(p_detail, 2000), public.app_actor(),
          CASE WHEN p_state IN ('succeeded','failed','rolled_back','refused','approved') THEN now() END)
  RETURNING id INTO v_id;
  v_event := CASE p_state WHEN 'available' THEN 'updater.available' WHEN 'awaiting_approval' THEN 'updater.available'
    WHEN 'approved' THEN 'updater.available' WHEN 'started' THEN 'updater.started' WHEN 'succeeded' THEN 'updater.succeeded'
    WHEN 'rolled_back' THEN 'updater.rolled_back' ELSE 'updater.failed' END;
  PERFORM public.updater_emit(v_event, v_id, jsonb_build_object('kind', p_kind, 'state', p_state, 'from_version', p_from, 'to_version', p_to, 'source', p_source));
  IF p_state = 'succeeded' THEN
    UPDATE public.settings SET value = to_jsonb(p_to), updated_at = now() WHERE key = 'updater.current_version';
  END IF;
  -- log_audit_write refuses a no-actor caller, so the token-proved host
  -- report (updater_report job, no actor) audits as a job row directly
  -- (the log_deployment precedent); an admin caller keeps log_audit_write.
  IF public.app_actor() IS NOT NULL THEN
    PERFORM public.log_audit_write('updater_' || p_state, 'updater_run', v_id::text, NULL,
      jsonb_build_object('kind', p_kind, 'from_version', p_from, 'to_version', p_to, 'source', p_source), coalesce(nullif(btrim(p_reason), ''), 'On-prem pull updater'));
  ELSE
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, via, job_name)
    VALUES ('updater_' || p_state, 'updater_run', v_id::text,
      jsonb_build_object('kind', p_kind, 'from_version', p_from, 'to_version', p_to, 'source', p_source),
      coalesce(nullif(btrim(p_reason), ''), 'On-prem pull updater'), 'job', 'updater_report');
  END IF;
  RETURN jsonb_build_object('id', v_id, 'kind', p_kind, 'state', p_state, 'from_version', p_from, 'to_version', p_to, 'source', p_source);
END $$;

-- Admin read door: settings (never the report token hash), last runs, pending events.
CREATE OR REPLACE FUNCTION public.updater_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin manages the on-prem updater.'));
  END IF;
  RETURN jsonb_build_object(
    'settings', coalesce((SELECT jsonb_object_agg(key, value) FROM public.settings WHERE key LIKE 'updater.%' AND key <> 'updater.report_token_hash'), '{}'::jsonb),
    'report_token_set', coalesce((SELECT value <> '""'::jsonb FROM public.settings WHERE key = 'updater.report_token_hash'), false),
    'runs', coalesce((SELECT jsonb_agg(r ORDER BY r.created_at DESC) FROM (
      SELECT id, kind, state, from_version, to_version, source, detail, created_at, finished_at
      FROM public.updater_runs ORDER BY created_at DESC LIMIT 50) r), '[]'::jsonb),
    'pending_events', (SELECT count(*)::int FROM public.updater_events WHERE processed_at IS NULL));
END $$;

REVOKE ALL ON FUNCTION public.updater_emit(text, uuid, jsonb) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.updater_events_consume(int) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.updater_record(text, text, text, text, text, text, text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.updater_state() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.updater_record(text, text, text, text, text, text, text), public.updater_state(), public.updater_events_consume(int) TO sham_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.updater_record(text, text, text, text, text, text, text), public.updater_state(), public.updater_events_consume(int) TO pmis_app';
  END IF;
END $$;

DO $$ BEGIN
  IF to_regclass('public.audit_log') IS NOT NULL THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('onprem_pull_updater_applied', 'workflow', NULL, jsonb_build_object('migration', 97031), 'On-Prem Pull Updater (migration 97031, items 118-123).');
  END IF;
END $$;

-- Data reset coverage (0152): the updater run journal and its Outbox events are
-- operational records deleted with the sites part (the installer_runs
-- precedent, 9966), children before parents. Idempotent.
DO $$
DECLARE def text; anchor text := '(''baseline_entries'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''updater_runs''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the baseline_entries anchor was not found'; END IF;
    EXECUTE replace(def, anchor, anchor || ', (''updater_events'', ''delete'', ''sites'', ''ARRAY[''''sites'''']''), (''updater_runs'', ''delete'', ''sites'', ''ARRAY[''''sites'''']'')');
  END IF;
END $$;
DO $$
DECLARE r record; def text; hit int := 0; marker text := '''baseline_entries'', ''baseline_versions'',';
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''updater_events''' IN def) = 0 THEN
        EXECUTE replace(def, marker, '''updater_events'', ''updater_runs'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the delete-order anchor was not found'; END IF;
END $$;
