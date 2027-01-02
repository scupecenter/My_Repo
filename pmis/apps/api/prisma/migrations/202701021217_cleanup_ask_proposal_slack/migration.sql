-- 202701021217_cleanup_ask_proposal_slack (package 5 Slack completion).
-- The parallel slack_messages queue is abolished: every Slack outbound
-- delivery, inbound event and connection record now lives on the ONE
-- outbox, automation_event_outbox (source 'connector', subject_key
-- 'connector:slack'). Existing slack_messages rows are migrated first
-- (queued/failed -> pending, sent/processed/received -> done, conflict
-- -> dead), the doors keep their signatures and return shapes, then the
-- table is dropped. Outbound rows carry available_at far in the future
-- while pending so the automation drain never consumes a Slack delivery
-- before the Slack dispatch job posts it; inbound rows are due at once
-- for the automation engine. Retry is bounded (5 attempts, backoff in
-- available_at) and then dead-letter (status 'dead'), dedupe is the
-- outbox dedupe_key, and the delivery log is the outbox row itself.
-- Mirror: db/sql/202701021217_cleanup_ask_proposal_slack.sql (byte-identical).

-- ------------------------------------------------ migrate existing rows
DO $$
BEGIN
  IF to_regclass('public.slack_messages') IS NULL THEN RETURN; END IF;
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, available_at, created_at)
  SELECT 'slack:' || md5(m.dedup_key), 'connector',
    CASE WHEN m.direction = 'inbound' THEN 'slack_inbound' ELSE 'slack_message' END,
    jsonb_build_object('connection_key', 'slack', 'direction', m.direction,
      'channel', m.channel, 'workspace_name', m.workspace_name,
      'entity_type', m.entity_type, 'local_id', m.local_id,
      'external_id', m.external_id, 'event_type', m.event_type,
      'title', m.title, 'text', m.text, 'payload', m.payload,
      'note', m.note, 'legacy_status', m.status),
    'connector:slack',
    CASE WHEN m.status IN ('queued', 'failed') THEN 'pending'
         WHEN m.status = 'conflict' THEN 'dead' ELSE 'done' END,
    COALESCE((m.payload->>'attempts')::integer, 0),
    CASE WHEN m.direction = 'outbound' AND m.status IN ('queued', 'failed')
         THEN now() + interval '100 years' ELSE now() END,
    m.created_at
  FROM public.slack_messages m
  ON CONFLICT (dedupe_key) DO NOTHING;
END $$;

-- ------------------------------------------------ one outbox, forced RLS
ALTER TABLE public.automation_event_outbox ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.automation_event_outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ext_integration_settings FORCE ROW LEVEL SECURITY;

-- Delivery-log shape of one Slack outbox row (same fields the old
-- slack_message_json returned, plus attempts/dead-letter state).
CREATE OR REPLACE FUNCTION public.slack_outbox_json(p public.automation_event_outbox)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', p.id,
    'direction', p.subject->>'direction', 'channel', p.subject->>'channel',
    'workspace_name', p.subject->>'workspace_name',
    'entity_type', p.subject->>'entity_type', 'local_id', p.subject->>'local_id',
    'external_id', p.subject->>'external_id', 'event_type', p.subject->>'event_type',
    'title', COALESCE(p.subject->>'title', ''), 'text', COALESCE(p.subject->>'text', ''),
    'status', CASE WHEN p.status = 'pending' THEN 'queued'
                   WHEN p.status = 'dead' THEN 'failed'
                   WHEN p.subject->>'direction' = 'inbound' THEN 'processed'
                   ELSE 'sent' END,
    'outbox_status', p.status, 'attempts', p.attempts,
    'dead_letter', p.status = 'dead',
    'note', COALESCE(p.subject->>'note', p.last_error),
    'payload', COALESCE(p.subject->'payload', '{}'::jsonb),
    'table', 'automation_event_outbox',
    'created_at', p.created_at, 'processed_at', p.processed_at)
$$;

CREATE OR REPLACE FUNCTION public.slack_message_create(p_json jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.automation_event_outbox%ROWTYPE; v_dedupe text;
BEGIN
  PERFORM public.ext_require_enabled('slack');
  PERFORM public.ext_require_write();
  PERFORM public.calc_require_reason(p_reason);
  IF NULLIF(btrim(COALESCE(p_json->>'channel', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A channel is required.'));
  END IF;
  IF NULLIF(btrim(COALESCE(p_json->>'dedup_key', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A dedup key is required.'));
  END IF;
  v_dedupe := 'slack:' || md5(btrim(p_json->>'dedup_key'));
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, available_at)
  VALUES (v_dedupe, 'connector', 'slack_message',
    jsonb_build_object('connection_key', 'slack', 'direction', 'outbound',
      'channel', btrim(p_json->>'channel'),
      'workspace_name', NULLIF(btrim(COALESCE(p_json->>'workspace_name', '')), ''),
      'entity_type', NULLIF(p_json->>'entity_type', ''),
      'local_id', NULLIF(btrim(COALESCE(p_json->>'local_id', '')), ''),
      'event_type', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'notify'),
      'title', left(COALESCE(p_json->>'title', ''), 300),
      'text', left(COALESCE(p_json->>'text', ''), 2000),
      'payload', COALESCE(p_json->'payload', '{}'::jsonb)),
    'connector:slack', 'pending', 0, now() + interval '100 years')
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING * INTO row;
  IF row.id IS NULL THEN
    SELECT * INTO row FROM public.automation_event_outbox WHERE dedupe_key = v_dedupe;
    RETURN public.slack_outbox_json(row) || jsonb_build_object('duplicate', true);
  END IF;
  PERFORM public.ext_audit('slack_message_create', 'slack_message', row.id::text, NULL,
    jsonb_build_object('channel', row.subject->>'channel',
      'event_type', row.subject->>'event_type', 'table', 'automation_event_outbox'),
    btrim(p_reason));
  RETURN public.slack_outbox_json(row) || jsonb_build_object('duplicate', false);
END $$;

CREATE OR REPLACE FUNCTION public.slack_message_mark(p_id uuid, p_status text,
  p_note text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.automation_event_outbox%ROWTYPE;
BEGIN
  PERFORM public.ext_require_write();
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.automation_event_outbox SET
    status = CASE WHEN p_status = 'sent' THEN 'done'
                  WHEN attempts + 1 >= 5 THEN 'dead' ELSE 'pending' END,
    attempts = attempts + 1,
    available_at = CASE WHEN p_status = 'failed' AND attempts + 1 < 5
                        THEN now() + interval '100 years' ELSE available_at END,
    last_error = CASE WHEN p_status = 'failed' THEN left(p_note, 500) ELSE NULL END,
    subject = subject || jsonb_build_object('note', p_note,
      'external_id', COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''),
                              subject->>'external_id')),
    processed_at = now(), updated_at = now()
   WHERE id = p_id AND source = 'connector' AND subject_key = 'connector:slack'
   RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('slack_message_mark', 'slack_message', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'attempts', row.attempts, 'note', p_note),
    'Channel chat send result.');
  RETURN public.slack_outbox_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.slack_connection_record(p_json jsonb, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.automation_event_outbox%ROWTYPE; cfg jsonb := public.slack_config();
  v_dedupe text; v_event text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  v_event := COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'connection_test');
  v_dedupe := 'slack:' || md5(COALESCE(NULLIF(btrim(p_json->>'dedup_key'), ''),
    'connection_test:' || gen_random_uuid()::text));
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, available_at, processed_at)
  VALUES (v_dedupe, 'connector', 'slack_log',
    jsonb_build_object('connection_key', 'slack', 'direction', 'outbound',
      'channel', COALESCE(NULLIF(btrim(p_json->>'channel'), ''),
                          NULLIF(cfg->>'channel', ''), 'unknown'),
      'workspace_name', NULLIF(cfg->>'workspace_name', ''),
      'event_type', v_event,
      'title', left(COALESCE(p_json->>'title', 'Connection test'), 300), 'text', '',
      'payload', COALESCE(p_json->'detail', '{}'::jsonb),
      'note', NULLIF(p_json->>'note', '')),
    'connector:slack',
    -- An OAuth start stays pending until its callback consumes it.
    CASE WHEN v_event = 'oauth_start' THEN 'pending' ELSE 'done' END,
    0, now() + interval '100 years',
    CASE WHEN v_event = 'oauth_start' THEN NULL ELSE now() END)
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING * INTO row;
  IF row.id IS NULL THEN
    SELECT * INTO row FROM public.automation_event_outbox WHERE dedupe_key = v_dedupe;
    RETURN public.slack_outbox_json(row) || jsonb_build_object('duplicate', true);
  END IF;
  PERFORM public.ext_audit('slack_connection_record', 'slack_message', row.id::text, NULL,
    jsonb_build_object('event_type', v_event, 'status', row.status), btrim(p_reason));
  RETURN public.slack_outbox_json(row) || jsonb_build_object('duplicate', false);
END $$;

CREATE OR REPLACE FUNCTION public.slack_oauth_store(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur public.ext_integration_settings%ROWTYPE;
  start_row public.automation_event_outbox%ROWTYPE;
BEGIN
  PERFORM public.arc19_caller_check('slack_oauth_store');
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_oauth' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed slack_oauth job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Draft -> Connect -> Test -> Enable: the single-use state nonce is
  -- the proof; OAuth may complete on a configured draft.
  IF NULLIF(btrim(COALESCE(p_json->>'secret_enc', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'An encrypted secret is required.'));
  END IF;
  UPDATE public.automation_event_outbox
     SET status = 'done', processed_at = now(), updated_at = now(),
         subject = subject || jsonb_build_object('note', 'OAuth connected.')
   WHERE dedupe_key = 'slack:' || md5('oauth_state:' || COALESCE(p_json->>'state_nonce', ''))
     AND status = 'pending'
   RETURNING * INTO start_row;
  IF start_row.id IS NULL THEN
    PERFORM public.wf_err('validation_failed',
      jsonb_build_object('detail', 'The OAuth state is unknown or already used.'));
  END IF;
  -- OAuth changed the secret and identity fields: any earlier Test
  -- proof is stripped, so enabling needs a fresh fingerprint Test.
  UPDATE public.ext_integration_settings SET
    secret_enc = p_json->>'secret_enc',
    config = (config - '_slack_activation_proof') || jsonb_strip_nulls(jsonb_build_object(
      'workspace_name', NULLIF(btrim(COALESCE(p_json->>'workspace_name', '')), ''),
      'team_id', NULLIF(btrim(COALESCE(p_json->>'team_id', '')), ''),
      'bot_user_id', NULLIF(btrim(COALESCE(p_json->>'bot_user_id', '')), ''))),
    version = version + 1, updated_at = now()
   WHERE kind = 'slack' RETURNING * INTO cur;
  IF cur.kind IS NULL THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('slack_oauth_store', 'ext_integration_setting', 'slack', NULL,
    jsonb_build_object('workspace_name', cur.config->>'workspace_name',
      'team_id', cur.config->>'team_id'),
    'OAuth bot token stored encrypted.');
  RETURN jsonb_build_object('ok', true, 'workspace_name', cur.config->>'workspace_name',
    'team_id', cur.config->>'team_id', 'enabled', cur.enabled);
END $$;

CREATE OR REPLACE FUNCTION public.slack_queued(p_limit integer DEFAULT 50) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_dispatch' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  RETURN jsonb_build_object('messages', COALESCE((
    SELECT jsonb_agg(public.slack_outbox_json(x) ORDER BY x.created_at)
      FROM (SELECT * FROM public.automation_event_outbox
             WHERE source = 'connector' AND subject_key = 'connector:slack'
               AND event = 'slack_message' AND status = 'pending'
               AND subject->>'event_type' NOT IN ('connection_test', 'oauth_start')
               AND (attempts = 0 OR processed_at < now() - interval '1 minute')
             ORDER BY created_at
             LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200))) x), '[]'::jsonb),
    'table', 'automation_event_outbox');
END $$;

CREATE OR REPLACE FUNCTION public.slack_message_mark_job(p_id uuid, p_status text,
  p_note text, p_external_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE row public.automation_event_outbox%ROWTYPE;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_dispatch' THEN
    PERFORM public.calc_require_admin('admin.settings', true);
  END IF;
  IF p_status NOT IN ('sent', 'failed') THEN PERFORM public.wf_err('validation_failed'); END IF;
  UPDATE public.automation_event_outbox SET
    status = CASE WHEN p_status = 'sent' THEN 'done'
                  WHEN attempts + 1 >= 5 THEN 'dead' ELSE 'pending' END,
    attempts = attempts + 1,
    available_at = now() + interval '100 years',
    last_error = CASE WHEN p_status = 'failed' THEN left(p_note, 500) ELSE NULL END,
    subject = subject || jsonb_build_object('note', p_note,
      'external_id', COALESCE(NULLIF(btrim(COALESCE(p_external_id, '')), ''),
                              subject->>'external_id')),
    processed_at = now(), updated_at = now()
   WHERE id = p_id AND source = 'connector' AND subject_key = 'connector:slack'
   RETURNING * INTO row;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.ext_audit('slack_message_dispatch', 'slack_message', row.id::text, NULL,
    jsonb_build_object('status', row.status, 'attempts', row.attempts, 'note', p_note),
    'Channel chat dispatch.');
  RETURN public.slack_outbox_json(row);
END $$;

CREATE OR REPLACE FUNCTION public.slack_queue_event(p_event text, p_dedup text,
  p_title text, p_text text, p_entity text, p_local text, p_payload jsonb) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.slack_config(); notify jsonb := cfg->'notify_on';
BEGIN
  PERFORM public.arc19_caller_check('slack_queue_event');
  IF NOT public.ext_enabled('slack') THEN RETURN; END IF;
  IF notify IS NOT NULL AND jsonb_typeof(notify) = 'array'
     AND NOT (notify @> jsonb_build_array(p_event)) THEN RETURN; END IF;
  BEGIN
    INSERT INTO public.automation_event_outbox
      (dedupe_key, source, event, subject, subject_key, status, attempts, available_at)
    VALUES ('slack:' || md5(p_dedup), 'connector', 'slack_message',
      jsonb_build_object('connection_key', 'slack', 'direction', 'outbound',
        'channel', COALESCE(NULLIF(cfg->>'channel', ''), 'unknown'),
        'workspace_name', NULLIF(cfg->>'workspace_name', ''),
        'entity_type', NULLIF(p_entity, ''), 'local_id', NULLIF(p_local, ''),
        'event_type', p_event, 'title', left(p_title, 300),
        'text', left(p_text, 2000), 'payload', COALESCE(p_payload, '{}'::jsonb)),
      'connector:slack', 'pending', 0, now() + interval '100 years')
    ON CONFLICT (dedupe_key) DO NOTHING;
  EXCEPTION WHEN insufficient_privilege THEN
    RETURN;
  END;
END $$;

CREATE OR REPLACE FUNCTION public.slack_event_inbound(p_json jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev public.automation_event_outbox%ROWTYPE;
  v_entity text := NULLIF(p_json->>'entity_type', '');
  v_local text := NULLIF(btrim(COALESCE(p_json->>'local_id', '')), '');
  v_found boolean := false;
  v_note text;
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'slack_inbound' THEN
    RAISE EXCEPTION 'permission denied: this door runs only as the signed slack_inbound job'
      USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.ext_require_enabled('slack');
  IF v_entity IS NOT NULL AND v_local IS NOT NULL THEN
    IF v_entity = 'task' THEN
      SELECT EXISTS (SELECT 1 FROM public.task_instances WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'site' THEN
      SELECT EXISTS (SELECT 1 FROM public.sites WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'record' THEN
      SELECT EXISTS (SELECT 1 FROM public.register_records WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'decision' THEN
      SELECT EXISTS (SELECT 1 FROM public.connect_meeting_decisions WHERE id::text = v_local) INTO v_found;
    ELSIF v_entity = 'meeting' THEN
      SELECT EXISTS (SELECT 1 FROM public.connect_meetings WHERE id::text = v_local) INTO v_found;
    ELSE
      v_found := true;
    END IF;
    v_note := CASE WHEN v_found THEN 'linked to ' || v_entity || ' ' || v_local
                   ELSE 'unlinked: no ' || v_entity || ' with id ' || v_local END;
  ELSE
    v_note := 'unlinked: no local record named';
  END IF;
  -- Inbound rides the one outbox due at once: the automation engine
  -- applies it (field-mapped subject), dedupe makes redelivery a no-op.
  INSERT INTO public.automation_event_outbox
    (dedupe_key, source, event, subject, subject_key, status, attempts, available_at)
  VALUES ('slack:' || md5(btrim(p_json->>'dedup_key')), 'connector', 'slack_inbound',
    jsonb_build_object('connection_key', 'slack', 'direction', 'inbound',
      'channel', COALESCE(NULLIF(btrim(p_json->>'channel'), ''), 'unknown'),
      'workspace_name', NULLIF(btrim(COALESCE(p_json->>'workspace_name', '')), ''),
      'entity_type', v_entity, 'local_id', v_local,
      'event_type', COALESCE(NULLIF(btrim(p_json->>'event_type'), ''), 'message'),
      'title', left(COALESCE(p_json->>'title', ''), 300),
      'text', left(COALESCE(p_json->>'text', ''), 2000),
      'payload', COALESCE(p_json->'payload', '{}'::jsonb),
      'mapped', COALESCE(p_json->'mapped', '{}'::jsonb),
      'conflict', COALESCE(p_json->'conflict', 'null'::jsonb),
      'note', v_note),
    'connector:slack', 'pending', 0, now())
  ON CONFLICT (dedupe_key) DO NOTHING RETURNING * INTO ev;
  IF ev.id IS NULL THEN RETURN jsonb_build_object('duplicate', true); END IF;
  PERFORM public.ext_audit('slack_event_inbound', 'slack_message', ev.id::text, NULL,
    jsonb_build_object('channel', ev.subject->>'channel',
      'event_type', ev.subject->>'event_type', 'note', v_note,
      'table', 'automation_event_outbox'),
    'Inbound channel chat event.');
  RETURN jsonb_build_object('duplicate', false, 'event_id', ev.id,
    'status', 'processed', 'note', v_note, 'table', 'automation_event_outbox');
END $$;

CREATE OR REPLACE FUNCTION public.slack_messages_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NOT (public.app_actor_is_admin('admin.settings', 'view'::"PermissionAction")
       OR public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction")) THEN
    PERFORM public.wf_err('action_forbidden');
  END IF;
  RETURN jsonb_build_object('items', COALESCE((
    SELECT jsonb_agg(public.slack_outbox_json(m) ORDER BY m.created_at DESC)
    FROM (SELECT * FROM public.automation_event_outbox
           WHERE source = 'connector' AND subject_key = 'connector:slack'
           ORDER BY created_at DESC LIMIT 200) m), '[]'::jsonb),
    'table', 'automation_event_outbox');
END $$;

-- Complete delete (point 5): the ext row itself (config + sealed secret
-- + proof) and EVERY Slack outbox row (pending, dead and done log) go;
-- the settings-registry catalog declaration stays (it declares the
-- connector, it is not the connection). Nothing can send or receive
-- until re-entry + Test.
CREATE OR REPLACE FUNCTION public.slack_connection_delete(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_outbox integer := 0; v_ext integer := 0;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  DELETE FROM public.automation_event_outbox
   WHERE source = 'connector' AND subject_key = 'connector:slack';
  GET DIAGNOSTICS v_outbox = ROW_COUNT;
  DELETE FROM public.ext_integration_settings WHERE kind = 'slack';
  GET DIAGNOSTICS v_ext = ROW_COUNT;
  PERFORM public.ext_audit('slack_connection_delete', 'ext_integration_setting', 'slack',
    NULL, jsonb_build_object('deleted', true, 'ext_rows', v_ext,
      'outbox_rows_deleted', v_outbox), btrim(p_reason));
  RETURN jsonb_build_object('kind', 'slack', 'deleted', true, 'enabled', false,
    'config', '{}'::jsonb, 'has_secret', false, 'outbox_rows_deleted', v_outbox);
END $$;

-- Catalog/tab (points 1-2): Slack in tab 2 (Messaging & notifications),
-- OFF by default, in the settings registry when present.
DO $$
BEGIN
  IF to_regclass('public.settings_registry') IS NULL THEN RETURN; END IF;
  IF (SELECT count(*) FROM information_schema.columns
       WHERE table_schema = 'public' AND table_name = 'settings_registry'
         AND column_name IN ('key','group_name','kind','default_value','owner_door',
                             'screen','description','source','updated_at')) < 9 THEN
    RETURN;
  END IF;
  INSERT INTO public.settings_registry
    (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at)
  VALUES ('integrations.connector.slack', 'integrations', 'object',
    '{"enabled": false, "tab": 2, "package": 5}'::jsonb, 'slack_connection_delete',
    '/settings/security/integrations',
    'Slack connector, OFF by default; Draft -> Test fingerprint -> Enable.',
    'package 5 Slack (999988)', now())
  ON CONFLICT (key) DO NOTHING;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
      'slack_outbox_json(automation_event_outbox)',
      'slack_message_create(jsonb,text)', 'slack_message_mark(uuid,text,text,text)',
      'slack_connection_record(jsonb,text)', 'slack_oauth_store(jsonb)',
      'slack_queued(integer)', 'slack_message_mark_job(uuid,text,text,text)',
      'slack_queue_event(text,text,text,text,text,text,jsonb)',
      'slack_event_inbound(jsonb)', 'slack_messages_json()',
      'slack_connection_delete(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION slack_message_create(jsonb, text),
      slack_message_mark(uuid, text, text, text), slack_connection_record(jsonb, text),
      slack_oauth_store(jsonb), slack_queued(integer),
      slack_message_mark_job(uuid, text, text, text),
      slack_event_inbound(jsonb), slack_messages_json(), slack_connection_delete(text)
      TO sham_app;
  END IF;
END $$;

-- The parallel queue table is gone; its rows live on the one outbox.
DROP FUNCTION IF EXISTS public.slack_message_json(public.slack_messages);
DROP TABLE IF EXISTS public.slack_messages;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'slack_package5_outbox_applied', 'workflow', NULL,
  jsonb_build_object('setting', 'integrations.connector.slack', 'tab', 2,
    'outbox', 'automation_event_outbox', 'dropped_table', 'slack_messages'),
  'Package 5 Slack: slack_messages abolished into automation_event_outbox (migration 999988).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'slack_package5_outbox_applied');
