-- 12231_ai48_tick_lock_wait: the ai48 background trigger tick waits for a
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
