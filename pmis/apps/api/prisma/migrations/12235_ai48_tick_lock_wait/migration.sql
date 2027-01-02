-- 12235_ai48_tick_lock_wait: the ai48 background trigger tick waits for a
-- concurrent tick instead of silently skipping its escalation pass.
-- pg_try_advisory_xact_lock returned escalated=0/locked=true whenever another
-- transaction held the tick lock, so overdue work in the losing transaction
-- was not escalated and parallel persisted-core tests raced each other.
-- The tick now takes the same advisory lock with a bounded wait; a timeout
-- fails the job run so the next scheduled tick retries, and no pass is lost.

CREATE OR REPLACE FUNCTION public.ai48_trigger_tick() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.ai48_records; escalated int := 0; dispatched jsonb;
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN
    RAISE EXCEPTION 'ai48: actor or signed job required' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM set_config('lock_timeout', '30s', true);
  PERFORM pg_advisory_xact_lock(hashtext('sham.ai48_triggers'));
  FOR r IN SELECT * FROM public.ai48_records
           WHERE deleted_at IS NULL AND due_at IS NOT NULL AND due_at < now()
             AND status IN ('open','pending','quarantined','active','awaiting-approval')
             AND NOT EXISTS (SELECT 1 FROM public.ai48_events e WHERE e.record_id = ai48_records.id
                             AND e.event = 'escalated' AND e.created_at > now() - interval '12 hours')
           ORDER BY due_at LIMIT 200 FOR UPDATE SKIP LOCKED LOOP
    INSERT INTO public.ai48_events (record_id, item_code, event, payload)
    VALUES (r.id, r.item_code, 'escalated', jsonb_build_object('due_at', r.due_at, 'status', r.status));
    INSERT INTO public.ai48_outbox (record_id, item_code, recipient_id, title, body, link)
    VALUES (r.id, r.item_code, r.owner_id, 'Overdue AI item ' || r.item_code, r.title, '/ai/design48');
    INSERT INTO public.audit_log (action, entity_type, entity_id, after, reason, module_key, via, job_name)
    VALUES ('ai48_escalated', 'ai48_record', r.id::text, public.ai48_record_json(r), 'due date passed', 'ai', 'job', 'ai48_triggers');
    escalated := escalated + 1;
  END LOOP;
  dispatched := public.ai48_outbox_dispatch(100);
  RETURN jsonb_build_object('escalated', escalated, 'outbox', dispatched);
END $$;

-- Late binding for the ai48 settings doors (same carrier, #4026): the
-- persisted-core copies that apply after 12042 in lexicographic order
-- (12044..12231 on main) redefine ai48_settings_save without the first-create
-- advisory lock and ai48_settings_rollback without the server-derived layer
-- guard, so the unguarded rollback was the live definition: a caller could
-- name another user's scope_id, read that user's settings history and have
-- the value copied into the caller's own layer by the save below. 12235
-- applies after every one of those copies, so it restores the guarded
-- definitions from 12042 verbatim as the final binding. CREATE OR REPLACE
-- keeps the existing owner and EXECUTE grants of both functions.

CREATE OR REPLACE FUNCTION public.ai48_settings_save(p_scope text, p_scope_id text, p_key text, p_value jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); old record; v int;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'ai48: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  IF p_reason IS NULL OR length(btrim(p_reason)) < 3 THEN RAISE EXCEPTION 'ai48: reason required' USING ERRCODE = 'raise_exception'; END IF;
  IF p_scope = 'user' THEN
    sid := actor::text; -- server-derived, body scope_id is ignored for the user layer
    IF NOT public.app_has_permission(actor, 'ai', 'view'::"PermissionAction") THEN
      RAISE EXCEPTION 'ai48: view on ai required' USING ERRCODE = 'insufficient_privilege'; END IF;
  ELSIF NOT public.app_actor_is_admin('admin.settings', 'edit'::"PermissionAction") THEN
    RAISE EXCEPTION 'ai48: edit on admin.settings required for shared layers' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  -- Serialize first creation of this exact layer: SELECT ... FOR UPDATE locks
  -- nothing while the row is absent, so concurrent first saves could both
  -- compute version 1 and overwrite each other through ON CONFLICT.
  PERFORM pg_advisory_xact_lock(hashtext('ai48_settings:' || p_scope || ':' || sid || ':' || p_key));
  SELECT * INTO old FROM public.ai48_settings WHERE scope = p_scope AND scope_id = sid AND key = p_key FOR UPDATE;
  v := coalesce(old.version, 0) + 1;
  INSERT INTO public.ai48_settings (scope, scope_id, key, value, version, reason, updated_by, updated_at)
  VALUES (p_scope, sid, p_key, p_value, v, p_reason, actor, now())
  ON CONFLICT (scope, scope_id, key) DO UPDATE SET value = EXCLUDED.value, version = EXCLUDED.version,
    reason = EXCLUDED.reason, updated_by = EXCLUDED.updated_by, updated_at = now();
  INSERT INTO public.ai48_settings_history (scope, scope_id, key, value, version, reason, changed_by)
  VALUES (p_scope, sid, p_key, p_value, v, p_reason, actor);
  INSERT INTO public.audit_log (action, entity_type, entity_id, actor_id, before, after, reason, module_key, via)
  VALUES ('ai48_settings_save', 'ai48_setting', p_scope || ':' || sid || ':' || p_key, actor,
          CASE WHEN old IS NULL THEN NULL ELSE old.value END, p_value, p_reason, 'ai', 'api');
  RETURN jsonb_build_object('scope', p_scope, 'scope_id', sid, 'key', p_key, 'value', p_value, 'version', v);
END $$;

CREATE OR REPLACE FUNCTION public.ai48_settings_rollback(p_scope text, p_scope_id text, p_key text, p_to_version int, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); sid text := coalesce(p_scope_id, ''); h record;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'ai48: signed-in actor required' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_scope IS NULL OR p_scope NOT IN ('global','tenant','project','role','user') THEN RAISE EXCEPTION 'ai48: bad scope' USING ERRCODE = 'raise_exception'; END IF;
  -- Server-derived layer identity, enforced before any history read: a
  -- client-supplied scope_id must never select another user's history, or
  -- the save below would copy that value into the caller's own layer.
  IF p_scope = 'user' THEN sid := actor::text;
  ELSIF p_scope IN ('global','tenant') THEN sid := ''; END IF;
  SELECT * INTO h FROM public.ai48_settings_history
   WHERE scope = p_scope AND scope_id = sid AND key = p_key AND version = p_to_version
   ORDER BY id DESC LIMIT 1;
  IF h IS NULL THEN RAISE EXCEPTION 'ai48: no such settings version' USING ERRCODE = 'raise_exception'; END IF;
  RETURN public.ai48_settings_save(p_scope, sid, p_key, h.value, p_reason);
END $$;
