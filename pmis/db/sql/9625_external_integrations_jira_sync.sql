-- 9625_external_integrations_jira_sync: Jira (FT-42) issue-type/status mapping + the scheduled sync tick that consumes direction, conflict_policy and sync_interval_minutes.
-- Mirror: db/sql/9625_external_integrations_jira_sync.sql (kept identical to prisma/migrations/9625_external_integrations_jira_sync/migration.sql).
--
-- WHAT THIS CHANGES. The Jira settings (migration 4296) already store direction, conflict_policy and
-- sync_interval_minutes, but nothing ever read them, and there was no way to say which Jira issue
-- type a local entity is or which Jira status a local status means. This migration adds the
-- consumer; it adds no new integration kind and no new setting row.
--   * Settings: the API validates two new optional Jira config fields (migration 9625, contract
--     0.15.9625): issue_type_map (local entity_type -> Jira issue type, e.g. task -> Task) and
--     status_map (local status -> Jira status, e.g. Open -> To Do). Empty maps mean the provider
--     default: unmapped values pass through unchanged. direction, conflict_policy and
--     sync_interval_minutes are unchanged in shape; they are now read.
--   * Links and relations: jira_sync_runs (new table) is the run log of every scheduled and manual
--     sync pass: trigger tick/manual, direction, status running/ok/failed/skipped, counts jsonb,
--     note, started/finished at. sync_links and sync_events are reused unchanged (4296): the tick
--     pushes through jira_sync_event_outbound / jira_sync_event_mark (the tick's own doors, since a
--     background pass has no signed-in admin) and pulls through jira_sync_inbound (the
--     policy-aware inbound door). Guarded by the ext_guarded() trigger, RLS definer-only (9178
--     pattern), data-reset KEEP.
--   * Triggers: the tick runs every 5 minutes in the API process (JobsService, registry code
--     jira_sync, seeded below, cadence minutes) and starts a pass only when jira_sync_tick_due()
--     is true: Jira enabled, sync_interval_minutes set (5-1440), and no pass started inside the
--     interval. A manual pass is the audited admin endpoint POST
--     /settings/integrations/external/jira/sync (reason; bypasses the interval, never the
--     enabled/config checks). A pass already running blocks a second one.
--   * Direction: two_way pushes then pulls; outbound pushes only; inbound pulls only. The push
--     phase covers links that are new (status linked), failed (status error) or locally changed
--     since their last sync; already-synced unchanged links are left alone, and inbound-only or
--     paused links are never pushed. The pull phase reads the Jira issues updated inside the last
--     interval (JQL updated >= -interval m) and applies each through jira_sync_inbound.
--   * Conflict policy: a conflict is a stale base version, a link whose local record changed
--     since its last sync (local_version set and updated_at past last_synced_at), or an
--     unresolved conflict on the link. manual (default) records the conflict and leaves the link
--     for a person; external_wins applies the Jira state and clears the conflict; local_wins
--     keeps the local state and records the skip. The same policy now also decides the signed
--     inbound webhook for Jira (POST /integrations/sync/jira/webhook); ERP keeps
--     sync_event_inbound unchanged.
--   * Input: the stored Jira setting (base_url, project_key, direction, conflict_policy,
--     sync_interval_minutes, issue_type_map, status_map) and the stored secret (the Jira API
--     token, Bearer, never hardcoded); the sync links and their stored payloads. Output: pushed
--     links are marked sent/failed with the error; pulled issues are applied, deduplicated,
--     conflicted or left unlinked, and every pass writes one jira_sync_runs row with counts.
--     Read: GET /settings/integrations/external/jira/sync/runs lists the runs and whether a
--     tick is due (Cache-Control: no-store).
-- Additive and safe to repeat. No kind added, so no settings-kind CHECK rebuild: 'jira' is
-- already allowed by 4296 and ext_settings_json() / ext_setting_save() are untouched.

CREATE TABLE IF NOT EXISTS public.jira_sync_runs (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  trigger      text NOT NULL CHECK (trigger IN ('tick', 'manual')),
  direction    text NOT NULL CHECK (direction IN ('two_way', 'inbound', 'outbound')),
  status       text NOT NULL DEFAULT 'running'
               CHECK (status IN ('running', 'ok', 'failed', 'skipped')),
  counts       jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(counts) = 'object'),
  note         text,
  started_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz
);
CREATE INDEX IF NOT EXISTS jira_sync_runs_started_idx ON public.jira_sync_runs (started_at DESC);

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['jira_sync_runs'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS b_%s_guarded ON public.%I', t, t);
    EXECUTE format('CREATE TRIGGER b_%s_guarded BEFORE INSERT OR UPDATE OR DELETE ON public.%I '
      'FOR EACH ROW EXECUTE FUNCTION public.ext_guarded()', t, t);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO pmis_definer', t);
    EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO pmis_reset_owner', t);
  END LOOP;
END $$;

-- Row-level security (9178 pattern): the table is closed to pmis_app by grants AND by RLS.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['jira_sync_runs'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS rls_definer ON public.%I', t);
    EXECUTE format('CREATE POLICY rls_definer ON public.%I TO pmis_definer, pmis_identity_owner, pmis_reset_owner USING (true) WITH CHECK (true)', t);
    -- Both app roles in one statement: app_grants.sql grants sham_app directly, so
    -- naming pmis_app alone would leave sham_app's own grant in place.
    EXECUTE format('REVOKE ALL ON public.%I FROM %s', t,
      CASE WHEN EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app')
           THEN 'sham_app, pmis_app' ELSE 'pmis_app' END);
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.jira_sync_run_json(p public.jira_sync_runs) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id, 'trigger', p.trigger, 'direction', p.direction,
    'status', p.status, 'counts', p.counts, 'note', p.note,
    'started_at', p.started_at, 'finished_at', p.finished_at)
$$;

-- True when Jira is enabled, a sync interval is set, and no pass started inside that interval.
-- A pass still running counts as started, unless it has been running for over 30 minutes (a
-- crashed pass must not block the tick forever). No actor check: the answer reveals only
-- whether a sync is due, never a setting or a secret.
CREATE OR REPLACE FUNCTION public.jira_sync_tick_due() RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_interval int; v_last timestamptz; v_status text;
BEGIN
  SELECT (config->>'sync_interval_minutes')::int INTO v_interval
    FROM public.ext_integration_settings WHERE kind = 'jira' AND enabled;
  IF v_interval IS NULL OR v_interval < 5 OR v_interval > 1440 THEN RETURN false; END IF;
  SELECT started_at, status INTO v_last, v_status FROM public.jira_sync_runs
   ORDER BY started_at DESC LIMIT 1;
  IF v_last IS NULL THEN RETURN true; END IF;
  IF v_status = 'running' AND v_last < now() - interval '30 minutes' THEN RETURN true; END IF;
  RETURN now() >= v_last + make_interval(mins => v_interval);
END $$;

-- Starts a sync pass: the tick (signed job jira_sync) or a signed-in admin (manual run-now).
-- A tick pass starts only when jira_sync_tick_due(); a manual pass always starts (it bypasses
-- the interval, never the enabled/config checks). A pass already running blocks a second one.
CREATE OR REPLACE FUNCTION public.jira_sync_run_start(p_trigger text, p_direction text, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run public.jira_sync_runs%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.ext_require_write(); END IF;
  PERFORM public.ext_require_enabled('jira');
  IF p_trigger NOT IN ('tick', 'manual') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'trigger is tick or manual.'));
  END IF;
  IF p_direction NOT IN ('two_way', 'inbound', 'outbound') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'direction is two_way, inbound or outbound.'));
  END IF;
  IF p_trigger = 'tick' AND NOT public.jira_sync_tick_due() THEN
    RETURN jsonb_build_object('due', false);
  END IF;
  IF EXISTS (SELECT 1 FROM public.jira_sync_runs
              WHERE status = 'running' AND started_at >= now() - interval '30 minutes') THEN
    RETURN jsonb_build_object('due', false, 'already_running', true);
  END IF;
  INSERT INTO public.jira_sync_runs (trigger, direction, status)
  VALUES (p_trigger, p_direction, 'running') RETURNING * INTO run;
  PERFORM public.ext_audit('jira_sync_run_start', 'jira_sync_run', run.id::text, NULL,
    jsonb_build_object('trigger', run.trigger, 'direction', run.direction),
    COALESCE(NULLIF(btrim(COALESCE(p_reason, '')), ''), 'Jira sync tick.'));
  RETURN jsonb_build_object('due', true) || public.jira_sync_run_json(run);
END $$;

-- Marks a pass finished: the tick (signed job jira_sync) or a signed-in admin (manual run-now).
CREATE OR REPLACE FUNCTION public.jira_sync_run_mark(p_id uuid, p_status text, p_counts jsonb, p_note text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE run public.jira_sync_runs%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.ext_require_write(); END IF;
  IF p_status NOT IN ('ok', 'failed', 'skipped') THEN
    PERFORM public.wf_err('validation_failed');
  END IF;
  UPDATE public.jira_sync_runs SET status = p_status, counts = COALESCE(p_counts, counts),
    note = p_note, finished_at = now()
   WHERE id = p_id RETURNING * INTO run;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('jira_sync_run_mark', 'jira_sync_run', run.id::text, NULL,
    jsonb_build_object('status', run.status, 'note', p_note), 'Jira sync pass result.');
  RETURN public.jira_sync_run_json(run);
END $$;

-- The tick's read of the Jira links and the recent runs: the tick (signed job jira_sync) or a
-- signed-in reader (the admin screen). The generic sync_links_json() needs a signed-in actor,
-- which a background pass has none of.
CREATE OR REPLACE FUNCTION public.jira_sync_links_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.ext_require_read(); END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.sync_link_json(l) ORDER BY l.updated_at DESC) FROM public.sync_links l
     WHERE l.system = 'jira'), '[]'::jsonb),
    'events', COALESCE((
    SELECT jsonb_agg(jsonb_build_object('id', e.id, 'direction', e.direction, 'event_type', e.event_type,
      'external_id', e.external_id, 'status', e.status, 'note', e.note, 'received_at', e.received_at)
      ORDER BY e.received_at DESC)
    FROM (SELECT * FROM public.sync_events WHERE system = 'jira' ORDER BY received_at DESC LIMIT 50) e),
    '[]'::jsonb));
END $$;

-- The runs and whether a tick is due (System Admin read).
CREATE OR REPLACE FUNCTION public.jira_sync_runs_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.ext_require_read();
  RETURN jsonb_build_object(
    'due', public.jira_sync_tick_due(),
    'interval_minutes', (SELECT (config->>'sync_interval_minutes')::int
                          FROM public.ext_integration_settings WHERE kind = 'jira'),
    'direction', (SELECT config->>'direction' FROM public.ext_integration_settings WHERE kind = 'jira'),
    'conflict_policy', (SELECT config->>'conflict_policy' FROM public.ext_integration_settings WHERE kind = 'jira'),
    'last_run', (SELECT public.jira_sync_run_json(r) FROM public.jira_sync_runs r ORDER BY r.started_at DESC LIMIT 1),
    'runs', COALESCE((
      SELECT jsonb_agg(public.jira_sync_run_json(r) ORDER BY r.started_at DESC)
      FROM (SELECT * FROM public.jira_sync_runs ORDER BY started_at DESC LIMIT 20) r), '[]'::jsonb));
END $$;

-- Outbound push record for the tick (signed job jira_sync) or a signed-in admin: the tick has no
-- signed-in admin, so sync_event_outbound (calc_require_admin) cannot serve it. Same insert and
-- same audit as the admin door; the API then calls the provider and marks the result.
CREATE OR REPLACE FUNCTION public.jira_sync_event_outbound(p_link uuid, p_dedup text, p_payload jsonb)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE link public.sync_links%ROWTYPE; ev public.sync_events%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.ext_require_write(); END IF;
  SELECT * INTO link FROM public.sync_links WHERE id = p_link FOR UPDATE;
  IF NOT FOUND OR link.system <> 'jira' THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_require_enabled('jira');
  IF link.direction = 'inbound' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This link is inbound only.'));
  END IF;
  IF link.status = 'paused' THEN
    PERFORM public.wf_err('conflict', jsonb_build_object('detail', 'This link is paused.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, link_id, dedup_key, status, payload)
  VALUES ('jira', 'outbound', 'push', link.external_id, link.id, p_dedup, 'queued',
          COALESCE(p_payload, '{}'::jsonb))
  RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_outbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', 'jira', 'external_id', link.external_id), 'Jira sync tick.');
  RETURN jsonb_build_object('event_id', ev.id, 'system', 'jira', 'external_id', link.external_id,
    'external_key', link.external_key, 'entity_type', link.entity_type, 'local_id', link.local_id,
    'status', ev.status);
END $$;

-- Marks a tick push sent/failed: the tick (signed job jira_sync) or a signed-in admin. Same
-- link update as sync_event_mark (sent -> synced, failed -> error).
CREATE OR REPLACE FUNCTION public.jira_sync_event_mark(p_event uuid, p_status text, p_note text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev public.sync_events%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'jira_sync' THEN PERFORM public.ext_require_write(); END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.sync_events SET status = p_status, note = p_note, processed_at = now()
   WHERE id = p_event RETURNING * INTO ev;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  IF ev.link_id IS NOT NULL THEN
    UPDATE public.sync_links SET
      status = CASE WHEN p_status = 'sent' THEN 'synced' ELSE 'error' END,
      last_error = CASE WHEN p_status = 'sent' THEN NULL ELSE p_note END,
      last_synced_at = CASE WHEN p_status = 'sent' THEN now() ELSE last_synced_at END,
      updated_at = now() WHERE id = ev.link_id;
  END IF;
  RETURN jsonb_build_object('event_id', ev.id, 'status', ev.status, 'note', ev.note);
END $$;

-- Policy-aware inbound for Jira: the signed webhook (job sync_inbound) or the tick pull
-- (job jira_sync). ERP keeps sync_event_inbound unchanged. A redelivery is a duplicate, never
-- processed twice. A conflict is a stale base version, a link whose local record changed since
-- its last sync (local_version set and updated_at past last_synced_at), or an unresolved
-- conflict on the link; the stored conflict_policy decides it: manual records the conflict,
-- external_wins applies the Jira state, local_wins keeps the local state and records the skip.
CREATE OR REPLACE FUNCTION public.jira_sync_inbound(p_json jsonb, p_policy text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.sync_events%ROWTYPE; link public.sync_links%ROWTYPE;
  v_status text := 'processed'; v_note text; v_existed boolean := false;
  v_conflict boolean := false; v_why text := '';
BEGIN
  IF public.app_ctx_get('job_name') NOT IN ('sync_inbound', 'jira_sync') THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed sync_inbound or jira_sync job' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('jira');
  IF p_policy NOT IN ('manual', 'external_wins', 'local_wins') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'conflict_policy is manual, external_wins or local_wins.'));
  END IF;
  INSERT INTO public.sync_events (system, direction, event_type, external_id, dedup_key, payload)
  VALUES ('jira', 'inbound', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'update'),
          NULLIF(btrim(COALESCE(p_json->>'external_id', '')), ''), btrim(p_json->>'dedup_key'),
          COALESCE(p_json->'payload', '{}'::jsonb))
  ON CONFLICT (dedup_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  SELECT * INTO link FROM public.sync_links
   WHERE system = 'jira' AND external_id = btrim(COALESCE(p_json->>'external_id', '')) FOR UPDATE;
  IF FOUND THEN v_existed := true; END IF;
  IF NOT FOUND AND NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '') IS NOT NULL
     AND NULLIF(p_json->>'entity_type', '') IS NOT NULL THEN
    INSERT INTO public.sync_links (system, entity_type, local_id, external_id, external_key, payload)
    VALUES ('jira', p_json->>'entity_type', btrim(p_json->>'local_id'),
            btrim(p_json->>'external_id'), NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''),
            COALESCE(p_json->'payload', '{}'::jsonb))
    ON CONFLICT (system, entity_type, local_id) DO UPDATE SET updated_at = now()
    RETURNING * INTO link;
  END IF;
  IF link.id IS NULL THEN
    v_note := 'unlinked: no sync link for this external id';
  ELSIF v_existed THEN
    IF link.status = 'conflict' THEN
      v_conflict := true; v_why := 'unresolved conflict on this link';
    ELSIF NULLIF(p_json->>'base_version', '') IS NOT NULL AND link.external_version IS NOT NULL
          AND p_json->>'base_version' <> link.external_version THEN
      v_conflict := true; v_why := 'stale base version; the link needs a manual decision';
    ELSIF link.local_version IS NOT NULL AND link.last_synced_at IS NOT NULL
          AND link.updated_at > link.last_synced_at THEN
      v_conflict := true; v_why := 'local record changed since the last sync';
    END IF;
    IF v_conflict AND p_policy = 'external_wins' THEN
      UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
        external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
        external_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''), external_key),
        payload = payload || COALESCE(p_json->'payload', '{}'::jsonb), updated_at = now()
        WHERE id = link.id RETURNING * INTO link;
      v_note := 'applied to link ' || link.id::text || ' (conflict resolved: external wins)';
    ELSIF v_conflict AND p_policy = 'local_wins' THEN
      v_note := 'local version kept (conflict_policy local_wins): ' || v_why;
    ELSIF v_conflict THEN
      v_status := 'conflict';
      v_note := v_why;
      UPDATE public.sync_links SET status = 'conflict', last_error = v_note, updated_at = now() WHERE id = link.id;
    ELSE
      UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
        external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
        external_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''), external_key),
        payload = payload || COALESCE(p_json->'payload', '{}'::jsonb), updated_at = now()
        WHERE id = link.id RETURNING * INTO link;
      v_note := 'applied to link ' || link.id::text;
    END IF;
  ELSE
    UPDATE public.sync_links SET status = 'synced', last_error = NULL, last_synced_at = now(),
      external_version = COALESCE(NULLIF(p_json->>'external_version', ''), external_version),
      external_key = COALESCE(NULLIF(btrim(COALESCE(p_json->>'external_key', '')), ''), external_key),
      payload = payload || COALESCE(p_json->'payload', '{}'::jsonb), updated_at = now()
      WHERE id = link.id RETURNING * INTO link;
    v_note := 'applied to link ' || link.id::text;
  END IF;
  UPDATE public.sync_events SET status = v_status, note = v_note, link_id = link.id,
    processed_at = now() WHERE id = ev.id RETURNING * INTO ev;
  PERFORM public.ext_audit('sync_event_inbound', 'sync_event', ev.id::text, NULL,
    jsonb_build_object('system', 'jira', 'status', v_status, 'external_id', ev.external_id),
    'Inbound Jira sync.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id, 'status', v_status,
    'note', v_note, 'link_id', link.id);
END $$;

-- The scheduled loop in the job registry (Report2 A2, 8040 pattern): the tick is a loop like
-- the others, default ON; the loop itself does nothing while Jira is off, so a registry row
-- never switches an external channel on. The registry test reads this seed (9625).
-- Default ON at minutes cadence: the loop does nothing while the Jira integration itself is
-- off, so activation stays one admin decision (the integration toggle), never a second switch.
-- DO UPDATE (not DO NOTHING): 9920 may already have seeded jira_sync hourly/OFF on an existing
-- database; this migration is the consumer landing, so it corrects that placeholder row.
INSERT INTO job_registry (code, label_en, label_ar, cadence, is_active) VALUES
  ('jira_sync', 'Jira sync tick', 'مزامنة Jira', 'minutes', true)
ON CONFLICT (code) DO UPDATE SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar,
  cadence = EXCLUDED.cadence, is_active = EXCLUDED.is_active;

-- Data reset: KEEP (sync run history is organisation records and audit history).
DO $$
DECLARE def text; marker text := '''api_tokens'', ';
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('jira_sync_runs' IN def) = 0 THEN
    IF position(marker IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no api_tokens row to patch'; END IF;
    EXECUTE replace(def, marker, marker || '''jira_sync_runs'', ');
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['jira_sync_run_json(jira_sync_runs)', 'jira_sync_tick_due()',
      'jira_sync_run_start(text,text,text)', 'jira_sync_run_mark(uuid,text,jsonb,text)',
      'jira_sync_links_json()', 'jira_sync_runs_json()',
      'jira_sync_event_outbound(uuid,text,jsonb)', 'jira_sync_event_mark(uuid,text,text)',
      'jira_sync_inbound(jsonb,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  GRANT EXECUTE ON FUNCTION ext_enabled(text), ext_require_enabled(text), ext_audit(text, text, text, jsonb, jsonb, text),
    wf_err(text, jsonb) TO pmis_definer;
  GRANT EXECUTE ON FUNCTION app_has_permission(uuid, text, "PermissionAction"),
    app_actor_is_admin(text, "PermissionAction", integer[]), calc_require_admin(text, boolean),
    calc_require_reason(text), wf_err(text, jsonb) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION jira_sync_tick_due(),
      jira_sync_run_start(text, text, text), jira_sync_run_mark(uuid, text, jsonb, text),
      jira_sync_links_json(), jira_sync_runs_json(),
      jira_sync_event_outbound(uuid, text, jsonb), jira_sync_event_mark(uuid, text, text),
      jira_sync_inbound(jsonb, text)
      TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_jira_sync_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_jira_sync',
          'tables', jsonb_build_array('jira_sync_runs')),
        'Jira (FT-42) issue-type/status mapping and the scheduled sync tick (migration 9625).');
