-- 999655_mobile_offline_first (item 85, 2026-12-24): Offline-first mobile over the
-- existing encrypted offline store (AES-256-GCM, connectmobile offline-store.ts +
-- web fieldOutbox IndexedDB), its queue, idempotency, conflict and recovery rules.
-- Mirror: db/sql/999655_mobile_offline_first.sql (byte-identical).
--
-- WHAT IS NEW, nothing parallel: one server ledger for offline operations
-- (mobile_offline_ops, idempotent on (user, client_op_id)), the offline_op ->
-- target_record links, per-device delta-sync cursors, the unified conflict-review
-- task (mobile_conflict_reviews: both versions kept, nothing written silently),
-- remote revoke/wipe columns on the existing device registry, and the settings-
-- engine key mobile.offline_sync (flag OFF by default) carrying the conflict
-- policy (manual_review | server_wins | last_write_wins). Replay applies through
-- the existing register / daily-plan doors in the API; this migration owns the
-- ledger, the links, the review task, the delta read and the events, emitted
-- through the one automation outbox door (automation_emit_event, source 'mobile',
-- events sync_completed / sync_conflict / sync_failed -- the canonical names
-- mobile.sync_completed, mobile.sync_conflict, mobile.sync_failed).
-- Queueable targets are exactly daily_plan, quality, permits_hse and
-- field_assignments. Approvals and security changes stay online-only.

SELECT set_config('app.region_ids', '*', true);

-- ------------------------------------------------------------------ settings (flag OFF)
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('mobile.offline_sync',
   '{"enabled": false, "conflict_policy": "manual_review", "auto_resolve": false, "keep_both_versions": true, "notify_on_conflict": true, "delta_page_size": 200, "max_ops_per_batch": 50, "remote_wipe_enabled": true, "review_task_sla_hours": 48}'::jsonb,
   '999655: Offline-first mobile sync (item 85), OFF by default. Changed only through admin_save_setting (the one settings engine door, 9640).', now())
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('mobile.offline_sync', 'mobile', 'object',
   '{"enabled": false, "conflict_policy": "manual_review", "auto_resolve": false, "keep_both_versions": true, "notify_on_conflict": true, "delta_page_size": 200, "max_ops_per_batch": 50, "remote_wipe_enabled": true, "review_task_sla_hours": 48}'::jsonb,
   'admin_save_setting', '/settings/connect/mobile',
   'Offline-first mobile sync: queue targets daily_plan/quality/permits_hse/field_assignments, conflict policy, delta page, remote wipe (migration 999655, item 85).',
   'mobile offline-first (999655): key seeded and declared by this migration', now(), ARRAY['global'],
   '{"required_keys":["enabled","conflict_policy","auto_resolve","keep_both_versions","notify_on_conflict","delta_page_size","max_ops_per_batch","remote_wipe_enabled","review_task_sla_hours"]}'::jsonb,
   '{"control":"json","section":"connect/mobile","label_en":"Offline-first mobile sync","label_ar":"مزامنة الجوال دون اتصال","order":85}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/field","en":"Field queue sync status","ar":"حالة مزامنة قائمة الميدان"},{"surface":"mobile","route":"connect-mobile/offline","en":"Offline replay and delta sync","ar":"إعادة التشغيل والمزامنة التفاضلية"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

-- Safe reader: unknown or malformed stored values fall back to the OFF defaults,
-- so a bad row can never turn the feature on or weaken the conflict policy.
CREATE OR REPLACE FUNCTION public.mobile_offline_sync_settings() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT s.value INTO v FROM public.settings s WHERE s.key = 'mobile.offline_sync';
  IF jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  RETURN jsonb_build_object(
    'enabled', coalesce((v ->> 'enabled')::boolean, false),
    'conflict_policy', CASE WHEN v ->> 'conflict_policy' IN ('manual_review', 'server_wins', 'last_write_wins')
                            THEN v ->> 'conflict_policy' ELSE 'manual_review' END,
    'auto_resolve', coalesce((v ->> 'auto_resolve')::boolean, false),
    'keep_both_versions', coalesce((v ->> 'keep_both_versions')::boolean, true),
    'notify_on_conflict', coalesce((v ->> 'notify_on_conflict')::boolean, true),
    'delta_page_size', least(500, greatest(1, CASE WHEN (v ->> 'delta_page_size') ~ '^[0-9]+$'
      THEN (v ->> 'delta_page_size')::integer ELSE 200 END)),
    'max_ops_per_batch', least(200, greatest(1, CASE WHEN (v ->> 'max_ops_per_batch') ~ '^[0-9]+$'
      THEN (v ->> 'max_ops_per_batch')::integer ELSE 50 END)),
    'remote_wipe_enabled', coalesce((v ->> 'remote_wipe_enabled')::boolean, true),
    'review_task_sla_hours', least(720, greatest(1, CASE WHEN (v ->> 'review_task_sla_hours') ~ '^[0-9]+$'
      THEN (v ->> 'review_task_sla_hours')::integer ELSE 48 END)));
END $$;

CREATE OR REPLACE FUNCTION public.mobile_offline_require() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s jsonb := public.mobile_offline_sync_settings();
BEGIN
  IF NOT coalesce((s ->> 'enabled')::boolean, false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Offline-first mobile sync is switched off.'));
  END IF;
  RETURN s;
END $$;

-- ------------------------------------------------------------------ ledger, links, cursors, review task
CREATE TABLE IF NOT EXISTS public.mobile_offline_ops (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  device_id        text CHECK (device_id IS NULL OR char_length(device_id) BETWEEN 1 AND 128),
  client_op_id     text NOT NULL CHECK (char_length(client_op_id) BETWEEN 1 AND 128),
  kind             text NOT NULL CHECK (kind IN ('register_create', 'register_edit', 'daily_plan_add_site', 'daily_plan_save_row')),
  register_key     text CHECK (register_key IS NULL OR register_key IN ('quality', 'permits_hse', 'field_assignments')),
  target_record_id text CHECK (target_record_id IS NULL OR char_length(target_record_id) <= 128),
  base_version     integer CHECK (base_version IS NULL OR base_version >= 0),
  client_updated_at timestamptz,
  payload          jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(payload) = 'object'),
  state            text NOT NULL DEFAULT 'applying' CHECK (state IN ('applying', 'done', 'conflict', 'attention', 'failed')),
  reason           text CHECK (reason IS NULL OR char_length(reason) <= 80),
  result           jsonb CHECK (result IS NULL OR jsonb_typeof(result) = 'object'),
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, client_op_id)
);
CREATE INDEX IF NOT EXISTS mobile_offline_ops_user_state ON public.mobile_offline_ops (user_id, state, created_at);
ALTER TABLE public.mobile_offline_ops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_offline_ops FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.mobile_offline_ops;
CREATE POLICY rls_select ON public.mobile_offline_ops FOR SELECT USING (user_id = public.app_actor());

-- offline_op <-> target_record: every record an op created or touched, so the
-- queue, the review task and the audit trail all point at the same target.
CREATE TABLE IF NOT EXISTS public.mobile_offline_op_links (
  op_id       uuid NOT NULL REFERENCES public.mobile_offline_ops (id) ON DELETE CASCADE,
  target_kind text NOT NULL CHECK (target_kind IN ('register_record', 'daily_plan', 'daily_plan_row')),
  target_id   text NOT NULL CHECK (char_length(target_id) BETWEEN 1 AND 128),
  register_key text CHECK (register_key IS NULL OR char_length(register_key) <= 80),
  relation    text NOT NULL DEFAULT 'created' CHECK (relation IN ('created', 'edited', 'conflicted')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (op_id, target_kind, target_id, relation)
);
ALTER TABLE public.mobile_offline_op_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_offline_op_links FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.mobile_offline_op_links;
CREATE POLICY rls_select ON public.mobile_offline_op_links FOR SELECT
  USING (EXISTS (SELECT 1 FROM public.mobile_offline_ops o WHERE o.id = op_id AND o.user_id = public.app_actor()));

CREATE TABLE IF NOT EXISTS public.mobile_sync_cursors (
  user_id    uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  device_id  text NOT NULL CHECK (char_length(device_id) BETWEEN 1 AND 128),
  cursor     text NOT NULL CHECK (char_length(cursor) BETWEEN 1 AND 200),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, device_id)
);
ALTER TABLE public.mobile_sync_cursors ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_sync_cursors FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.mobile_sync_cursors;
CREATE POLICY rls_select ON public.mobile_sync_cursors FOR SELECT USING (user_id = public.app_actor());

-- The unified conflict-review task: one open task per conflicted op, both
-- versions kept, assigned to the person who queued the op, SLA from settings.
-- Resolving is an explicit human choice; no door here writes the target record.
CREATE TABLE IF NOT EXISTS public.mobile_conflict_reviews (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  op_id            uuid NOT NULL UNIQUE REFERENCES public.mobile_offline_ops (id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES public.users (id) ON DELETE CASCADE,
  register_key     text,
  target_record_id text,
  policy           text NOT NULL CHECK (policy IN ('manual_review', 'server_wins', 'last_write_wins')),
  local_payload    jsonb NOT NULL DEFAULT '{}'::jsonb,
  server_snapshot  jsonb NOT NULL DEFAULT '{}'::jsonb,
  state            text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'resolved_mine', 'resolved_theirs', 'resolved_merge')),
  due_at           timestamptz NOT NULL DEFAULT now() + interval '48 hours',
  created_at       timestamptz NOT NULL DEFAULT now(),
  resolved_at      timestamptz,
  resolved_by      uuid REFERENCES public.users (id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS mobile_conflict_reviews_open ON public.mobile_conflict_reviews (user_id, state, due_at);
ALTER TABLE public.mobile_conflict_reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_conflict_reviews FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS rls_select ON public.mobile_conflict_reviews;
CREATE POLICY rls_select ON public.mobile_conflict_reviews FOR SELECT USING (user_id = public.app_actor());

-- Remote revoke/wipe on the existing device registry (9732): an admin (or the
-- owner) requests a wipe; the device wipes its encrypted store on next contact
-- and acknowledges; a revoked device can neither replay nor delta-sync.
ALTER TABLE public.connect_mobile_devices
  ADD COLUMN IF NOT EXISTS wipe_requested_at timestamptz,
  ADD COLUMN IF NOT EXISTS wipe_acked_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_reason text CHECK (revoked_reason IS NULL OR char_length(revoked_reason) <= 200);

-- ------------------------------------------------------------------ event emission (one outbox door)
-- Guarded by to_regprocedure so merge order never breaks the ledger: while the
-- automation intake is OFF the emit is a recorded no-op inside that door.
CREATE OR REPLACE FUNCTION public.mobile_offline_emit(p_event text, p_subject jsonb, p_dedupe text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN
    RETURN jsonb_build_object('status', 'no_intake', 'event', 'mobile.' || p_event);
  END IF;
  RETURN public.automation_emit_event('mobile', p_event,
    coalesce(p_subject, '{}'::jsonb) || jsonb_build_object('event_name', 'mobile.' || p_event),
    p_dedupe);
END $$;

-- ------------------------------------------------------------------ op claim / finalize
-- Claim is the idempotency gate: the first claim inserts 'applying'; any replay
-- of the same client_op_id returns the stored row and applies nothing twice.
-- A claim stuck in 'applying' past 15 minutes (crash between claim and finalize
-- in another transaction) is recovered as attention, never silently re-applied.
CREATE OR REPLACE FUNCTION public.mobile_offline_op_claim(
  p_device_id text, p_client_op_id text, p_kind text, p_register_key text,
  p_target_record_id text, p_base_version integer, p_client_updated_at timestamptz, p_payload jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); old public.mobile_offline_ops%ROWTYPE; v_id uuid;
BEGIN
  PERFORM public.mobile_offline_require();
  IF p_kind NOT IN ('register_create', 'register_edit', 'daily_plan_add_site', 'daily_plan_save_row')
     OR (p_kind LIKE 'register_%' AND coalesce(p_register_key, '') NOT IN ('quality', 'permits_hse', 'field_assignments'))
     OR char_length(coalesce(p_client_op_id, '')) NOT BETWEEN 1 AND 128
     OR jsonb_typeof(coalesce(p_payload, '{}'::jsonb)) <> 'object'
     OR pg_column_size(coalesce(p_payload, '{}'::jsonb)) > 262144 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/op', 'code', 'invalid',
        'message', 'A client_op_id, a queueable kind (daily_plan, quality, permits_hse, field_assignments) and an object payload of at most 256 KB are required.'))));
  END IF;
  IF p_device_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.connect_mobile_devices d
     WHERE d.user_id = v_actor AND d.device_id = p_device_id
       AND (d.revoked_at IS NOT NULL OR (d.wipe_requested_at IS NOT NULL AND d.wipe_acked_at IS NULL))) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This device is revoked or awaiting a remote wipe.'));
  END IF;
  SELECT * INTO old FROM public.mobile_offline_ops
   WHERE user_id = v_actor AND client_op_id = p_client_op_id;
  IF old.id IS NOT NULL THEN
    IF old.state = 'applying' AND old.updated_at < now() - interval '15 minutes' THEN
      UPDATE public.mobile_offline_ops SET state = 'attention', reason = 'recovery_stuck_applying', updated_at = now()
       WHERE id = old.id RETURNING * INTO old;
      PERFORM public.mobile_offline_emit('sync_failed',
        jsonb_build_object('subject_id', old.id, 'client_op_id', old.client_op_id, 'reason', 'recovery_stuck_applying'),
        'mobile:sync_failed:' || old.id::text || ':recovery');
    END IF;
    RETURN jsonb_build_object('op_id', old.id, 'client_op_id', old.client_op_id, 'state', old.state,
      'reason', old.reason, 'result', old.result, 'replayed', true);
  END IF;
  INSERT INTO public.mobile_offline_ops
    (user_id, device_id, client_op_id, kind, register_key, target_record_id, base_version, client_updated_at, payload)
  VALUES (v_actor, p_device_id, p_client_op_id, p_kind, p_register_key, p_target_record_id,
          p_base_version, p_client_updated_at, coalesce(p_payload, '{}'::jsonb))
  ON CONFLICT (user_id, client_op_id) DO NOTHING
  RETURNING id INTO v_id;
  IF v_id IS NULL THEN  -- a concurrent claim won; answer with its row
    SELECT * INTO old FROM public.mobile_offline_ops WHERE user_id = v_actor AND client_op_id = p_client_op_id;
    RETURN jsonb_build_object('op_id', old.id, 'client_op_id', old.client_op_id, 'state', old.state,
      'reason', old.reason, 'result', old.result, 'replayed', true);
  END IF;
  RETURN jsonb_build_object('op_id', v_id, 'client_op_id', p_client_op_id, 'state', 'applying', 'replayed', false);
END $$;

-- Finalize records the outcome, the target link and, on conflict, the unified
-- review task; it never writes the target record itself.
CREATE OR REPLACE FUNCTION public.mobile_offline_op_finalize(
  p_op_id uuid, p_state text, p_reason text, p_result jsonb,
  p_target_kind text, p_target_id text, p_server_snapshot jsonb)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); o public.mobile_offline_ops%ROWTYPE; s jsonb; v_review uuid;
BEGIN
  s := public.mobile_offline_require();
  IF p_state NOT IN ('done', 'conflict', 'attention', 'failed') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/state', 'code', 'invalid', 'message', 'state is done, conflict, attention or failed.'))));
  END IF;
  UPDATE public.mobile_offline_ops
     SET state = p_state, reason = left(p_reason, 80), result = p_result, updated_at = now(),
         target_record_id = coalesce(p_target_id, target_record_id)
   WHERE id = p_op_id AND user_id = v_actor AND state = 'applying'
  RETURNING * INTO o;
  IF o.id IS NULL THEN
    SELECT * INTO o FROM public.mobile_offline_ops WHERE id = p_op_id AND user_id = v_actor;
    IF o.id IS NULL THEN
      PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The offline operation does not exist.'));
    END IF;
    RETURN jsonb_build_object('op_id', o.id, 'client_op_id', o.client_op_id, 'state', o.state,
      'reason', o.reason, 'result', o.result, 'replayed', true);
  END IF;
  IF p_target_kind IS NOT NULL AND p_target_id IS NOT NULL THEN
    INSERT INTO public.mobile_offline_op_links (op_id, target_kind, target_id, register_key, relation)
    VALUES (o.id, p_target_kind, p_target_id, o.register_key,
            CASE WHEN p_state = 'conflict' THEN 'conflicted'
                 WHEN o.kind LIKE '%_create' OR o.kind = 'daily_plan_add_site' THEN 'created' ELSE 'edited' END)
    ON CONFLICT DO NOTHING;
  END IF;
  IF p_state = 'conflict' THEN
    INSERT INTO public.mobile_conflict_reviews
      (op_id, user_id, register_key, target_record_id, policy, local_payload, server_snapshot, due_at)
    VALUES (o.id, v_actor, o.register_key, coalesce(p_target_id, o.target_record_id),
            s ->> 'conflict_policy', o.payload, coalesce(p_server_snapshot, '{}'::jsonb),
            now() + make_interval(hours => (s ->> 'review_task_sla_hours')::integer))
    ON CONFLICT (op_id) DO NOTHING
    RETURNING id INTO v_review;
    PERFORM public.mobile_offline_emit('sync_conflict',
      jsonb_build_object('subject_id', o.id, 'client_op_id', o.client_op_id, 'register_key', o.register_key,
        'target_record_id', coalesce(p_target_id, o.target_record_id), 'review_id', v_review,
        'recipient_ids', jsonb_build_array(v_actor)),
      'mobile:sync_conflict:' || o.id::text);
  ELSIF p_state IN ('attention', 'failed') THEN
    PERFORM public.mobile_offline_emit('sync_failed',
      jsonb_build_object('subject_id', o.id, 'client_op_id', o.client_op_id, 'reason', p_reason,
        'recipient_ids', jsonb_build_array(v_actor)),
      'mobile:sync_failed:' || o.id::text);
  END IF;
  PERFORM public.log_audit_write('mobile_offline_op_' || p_state, 'mobile_offline_op', o.client_op_id, NULL,
    jsonb_build_object('kind', o.kind, 'register_key', o.register_key, 'reason', p_reason,
                       'target_kind', p_target_kind, 'target_id', p_target_id), NULL);
  RETURN jsonb_build_object('op_id', o.id, 'client_op_id', o.client_op_id, 'state', o.state,
    'reason', o.reason, 'result', o.result, 'review_id', v_review, 'replayed', false);
END $$;

-- Batch completion event (mobile.sync_completed), deduped per batch id.
CREATE OR REPLACE FUNCTION public.mobile_offline_batch_completed(p_batch_id text, p_counts jsonb) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.mobile_offline_require();
  IF char_length(coalesce(p_batch_id, '')) NOT BETWEEN 1 AND 128 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/batch_id', 'code', 'invalid', 'message', 'A batch id is required.'))));
  END IF;
  RETURN public.mobile_offline_emit('sync_completed',
    jsonb_build_object('subject_id', p_batch_id, 'counts', coalesce(p_counts, '{}'::jsonb),
      'recipient_ids', jsonb_build_array(public.app_actor())),
    'mobile:sync_completed:' || public.app_actor()::text || ':' || p_batch_id);
END $$;

-- ------------------------------------------------------------------ delta sync
-- Cursor is opaque to the client: '<updated_at ISO>|<kind>|<id>' of the last row
-- sent. Rows are the queueable registers (region-readable only) plus daily plans,
-- ordered by (updated_at, kind, id) so a page boundary never skips or repeats.
CREATE OR REPLACE FUNCTION public.mobile_offline_delta(p_device_id text, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); s jsonb; lim int;
        c_at timestamptz := '-infinity'::timestamptz; c_kind text := ''; c_id text := '';
        parts text[]; items jsonb; next_cursor text; n int;
BEGIN
  s := public.mobile_offline_require();
  lim := (s ->> 'delta_page_size')::integer;
  IF p_cursor IS NULL OR btrim(p_cursor) = '' THEN
    SELECT c.cursor INTO p_cursor FROM public.mobile_sync_cursors c
     WHERE c.user_id = v_actor AND c.device_id = p_device_id;
  END IF;
  IF p_cursor IS NOT NULL AND btrim(p_cursor) <> '' THEN
    parts := string_to_array(p_cursor, '|');
    IF array_length(parts, 1) = 3 THEN
      BEGIN c_at := parts[1]::timestamptz; c_kind := parts[2]; c_id := parts[3];
      EXCEPTION WHEN others THEN c_at := '-infinity'::timestamptz; c_kind := ''; c_id := ''; END;
    END IF;
  END IF;
  WITH delta AS (
    SELECT r.updated_at AS at, 'register_record'::text AS kind, r.id::text AS id,
           jsonb_build_object('kind', 'register_record', 'register_key', r.register_key, 'id', r.id,
             'entity_id', r.entity_id, 'state', r.state, 'version', r.version, 'version_no', r.version_no,
             'site_id', r.site_id, 'region_id', r.region_id, 'data', r.data, 'updated_at', r.updated_at) AS item
      FROM public.register_records r
     WHERE r.register_key IN ('quality', 'permits_hse', 'field_assignments')
       AND public.app_region_read(r.is_global, r.region_id)
    UNION ALL
    SELECT p.updated_at, 'daily_plan', p.id::text,
           jsonb_build_object('kind', 'daily_plan', 'id', p.id, 'region_id', p.region_id,
             'plan_date', p.plan_date, 'version', p.version, 'locked_at', p.locked_at, 'updated_at', p.updated_at)
      FROM public.daily_plans p
     WHERE public.app_region_read(false, p.region_id)
  ), page AS (
    SELECT * FROM delta
     WHERE (at, kind, id) > (c_at, c_kind, c_id)
     ORDER BY at, kind, id LIMIT lim
  )
  SELECT coalesce(jsonb_agg(item ORDER BY at, kind, id), '[]'::jsonb), count(*),
         (SELECT to_char(at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || kind || '|' || id
            FROM page ORDER BY at DESC, kind DESC, id DESC LIMIT 1)
    INTO items, n, next_cursor FROM page;
  IF next_cursor IS NOT NULL AND p_device_id IS NOT NULL THEN
    INSERT INTO public.mobile_sync_cursors (user_id, device_id, cursor)
    VALUES (v_actor, p_device_id, next_cursor)
    ON CONFLICT (user_id, device_id) DO UPDATE SET cursor = EXCLUDED.cursor, updated_at = now();
  END IF;
  RETURN jsonb_build_object('items', items, 'count', n,
    'cursor', coalesce(next_cursor, p_cursor), 'has_more', n >= lim);
END $$;

-- ------------------------------------------------------------------ status, reviews, remote revoke/wipe
CREATE OR REPLACE FUNCTION public.mobile_offline_status(p_device_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); s jsonb := public.mobile_offline_sync_settings(); d public.connect_mobile_devices%ROWTYPE;
BEGIN
  IF p_device_id IS NOT NULL THEN
    SELECT * INTO d FROM public.connect_mobile_devices
     WHERE user_id = v_actor AND device_id = p_device_id;
  END IF;
  RETURN jsonb_build_object(
    'settings', s,
    'device', CASE WHEN d.id IS NULL THEN NULL ELSE jsonb_build_object(
      'device_id', d.device_id, 'revoked', d.revoked_at IS NOT NULL,
      'wipe_requested', d.wipe_requested_at IS NOT NULL AND d.wipe_acked_at IS NULL,
      'last_seen_at', d.last_seen_at) END,
    'ops', jsonb_build_object(
      'applying', (SELECT count(*) FROM public.mobile_offline_ops WHERE user_id = v_actor AND state = 'applying'),
      'done', (SELECT count(*) FROM public.mobile_offline_ops WHERE user_id = v_actor AND state = 'done'),
      'conflict', (SELECT count(*) FROM public.mobile_offline_ops WHERE user_id = v_actor AND state = 'conflict'),
      'attention', (SELECT count(*) FROM public.mobile_offline_ops WHERE user_id = v_actor AND state IN ('attention', 'failed'))),
    'open_reviews', (SELECT count(*) FROM public.mobile_conflict_reviews WHERE user_id = v_actor AND state = 'open'),
    'cursor', (SELECT c.cursor FROM public.mobile_sync_cursors c WHERE c.user_id = v_actor AND c.device_id = p_device_id),
    'last_op_at', (SELECT max(updated_at) FROM public.mobile_offline_ops WHERE user_id = v_actor));
END $$;

CREATE OR REPLACE FUNCTION public.mobile_conflict_reviews_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor();
BEGIN
  PERFORM public.mobile_offline_require();
  RETURN jsonb_build_object('items', coalesce((
    SELECT jsonb_agg(jsonb_build_object('id', r.id, 'op_id', r.op_id, 'client_op_id', o.client_op_id,
             'register_key', r.register_key, 'target_record_id', r.target_record_id, 'policy', r.policy,
             'local_payload', r.local_payload, 'server_snapshot', r.server_snapshot, 'state', r.state,
             'due_at', r.due_at, 'created_at', r.created_at) ORDER BY r.created_at)
      FROM public.mobile_conflict_reviews r JOIN public.mobile_offline_ops o ON o.id = r.op_id
     WHERE r.user_id = v_actor AND r.state = 'open'), '[]'::jsonb));
END $$;

-- Resolve is a human decision record only: 'mine' re-queues through the normal
-- edit door from the client (fresh base version), 'theirs'/'merge' close the task.
-- This door writes no target record, so a conflict is never settled silently.
CREATE OR REPLACE FUNCTION public.mobile_conflict_review_resolve(p_review_id uuid, p_choice text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); r public.mobile_conflict_reviews%ROWTYPE;
BEGIN
  PERFORM public.mobile_offline_require();
  IF p_choice NOT IN ('mine', 'theirs', 'merge') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(
      jsonb_build_object('path', '/choice', 'code', 'invalid', 'message', 'choice is mine, theirs or merge.'))));
  END IF;
  UPDATE public.mobile_conflict_reviews
     SET state = 'resolved_' || p_choice, resolved_at = now(), resolved_by = v_actor
   WHERE id = p_review_id AND user_id = v_actor AND state = 'open'
  RETURNING * INTO r;
  IF r.id IS NULL THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The open conflict review does not exist.'));
  END IF;
  PERFORM public.log_audit_write('mobile_conflict_review_resolved', 'mobile_conflict_review', r.id::text, NULL,
    jsonb_build_object('choice', p_choice, 'register_key', r.register_key, 'target_record_id', r.target_record_id), NULL);
  RETURN jsonb_build_object('id', r.id, 'state', r.state, 'choice', p_choice,
    'requeue', p_choice = 'mine', 'local_payload', r.local_payload, 'server_snapshot', r.server_snapshot);
END $$;

-- Remote revoke/wipe: the owner, or a settings admin for any device of the named
-- user. Revoke stops replay/delta at once; wipe is executed by the device store
-- on next contact and acknowledged through mobile_device_wipe_ack.
CREATE OR REPLACE FUNCTION public.mobile_device_remote_revoke(
  p_user_id uuid, p_device_id text, p_wipe boolean, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); s jsonb; v_target uuid; n int;
BEGIN
  s := public.mobile_offline_sync_settings();
  IF p_wipe AND NOT coalesce((s ->> 'remote_wipe_enabled')::boolean, true) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Remote wipe is switched off.'));
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    PERFORM public.wf_err('reason_required', jsonb_build_object('detail', 'A reason is required.'));
  END IF;
  v_target := coalesce(p_user_id, v_actor);
  IF v_target <> v_actor THEN
    PERFORM public.mobile_require_settings_admin();
  END IF;
  UPDATE public.connect_mobile_devices
     SET revoked_at = coalesce(revoked_at, now()), revoked_reason = left(btrim(p_reason), 200),
         wipe_requested_at = CASE WHEN p_wipe THEN coalesce(wipe_requested_at, now()) ELSE wipe_requested_at END,
         updated_at = now()
   WHERE user_id = v_target AND device_id = p_device_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The device does not exist.'));
  END IF;
  PERFORM public.log_audit_write('connect_mobile_device_remote_revoke', 'connect_mobile_device', p_device_id, NULL,
    jsonb_build_object('user_id', v_target, 'wipe', p_wipe), btrim(p_reason));
  RETURN jsonb_build_object('device_id', p_device_id, 'revoked', true, 'wipe_requested', p_wipe);
END $$;

CREATE OR REPLACE FUNCTION public.mobile_device_wipe_ack(p_device_id text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v_actor uuid := public.app_actor(); n int;
BEGIN
  UPDATE public.connect_mobile_devices SET wipe_acked_at = now(), updated_at = now()
   WHERE user_id = v_actor AND device_id = p_device_id AND wipe_requested_at IS NOT NULL AND wipe_acked_at IS NULL;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    PERFORM public.log_audit_write('connect_mobile_device_wipe_ack', 'connect_mobile_device', p_device_id, NULL,
      jsonb_build_object('wiped', true), NULL);
  END IF;
  RETURN jsonb_build_object('device_id', p_device_id, 'wipe_acked', n > 0);
END $$;

-- ------------------------------------------------------------------ ownership and grants
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'mobile_offline_sync_settings()', 'mobile_offline_require()', 'mobile_offline_emit(text,jsonb,text)',
    'mobile_offline_op_claim(text,text,text,text,text,integer,timestamptz,jsonb)',
    'mobile_offline_op_finalize(uuid,text,text,jsonb,text,text,jsonb)',
    'mobile_offline_batch_completed(text,jsonb)', 'mobile_offline_delta(text,text)',
    'mobile_offline_status(text)', 'mobile_conflict_reviews_json()',
    'mobile_conflict_review_resolve(uuid,text)',
    'mobile_device_remote_revoke(uuid,text,boolean,text)', 'mobile_device_wipe_ack(text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
  END LOOP;
  FOREACH f IN ARRAY ARRAY['mobile_offline_ops', 'mobile_offline_op_links', 'mobile_sync_cursors', 'mobile_conflict_reviews'] LOOP
    EXECUTE format('ALTER TABLE public.%I OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT SELECT ON public.%I TO pmis_app', f);
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.%I FROM sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Data reset coverage: the op ledger is the idempotency record of work already
-- answered and the review task is an open human decision, so KEEP (0256 pattern,
-- patched in place exactly as 9732).
DO $$
DECLARE def text; marker text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  FOREACH marker IN ARRAY ARRAY['mobile_offline_ops', 'mobile_offline_op_links', 'mobile_sync_cursors', 'mobile_conflict_reviews'] LOOP
    IF position(marker IN def) = 0 THEN
      IF position($q$'local_credentials',$q$ IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan() has no local_credentials row to patch'; END IF;
      def := replace(def, $q$'local_credentials',$q$, $q$'local_credentials', '$q$ || marker || $q$',$q$);
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    EXECUTE 'GRANT SELECT, UPDATE ON public.mobile_offline_ops, public.mobile_offline_op_links, public.mobile_sync_cursors, public.mobile_conflict_reviews TO pmis_reset_owner';
  END IF;
END $$;
