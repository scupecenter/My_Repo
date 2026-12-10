-- ---------------------------------------------------------------------------------------------------------------------
-- 1841_bi_dataset_changed_event: a bi_dataset_changed event kind on the existing outbound engine (0612, 0860), for the BI feed.
-- Mirror: db/sql/1841_bi_dataset_changed_event.sql (kept identical to prisma/migrations/1841_bi_dataset_changed_event/migration.sql). Stacked on 0860 and 1821.
-- A destination lists the kind like any other. bi_dataset_changed_emit(key) queues one delivery per listening destination, the same
-- queue, signing, retry and mail path as every other event; nothing is queued while the outbound switch or the BI feed is off.
-- The payload carries the dataset key, the time and a link path only; a receiver then reads the feed with its own token (and `since`).
-- No new table, no queue, no signing, no log. The Report Center source calls the emit when its data changes (pkg A, step 3).
-- ---------------------------------------------------------------------------------------------------------------------
SELECT set_config('app.region_ids', '*', true);

GRANT SELECT ON outbound_destinations TO pmis_definer;

-- Union repair (A4 finding on #3807): the rebuild carries main's full 5066 catalog (approval_due, sla_escalation included)
-- plus this migration's bi_dataset_changed, so nothing main added after the fork is lost.
CREATE OR REPLACE FUNCTION outbound_event_kinds() RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT ARRAY['task_assigned', 'task_rejected', 'reassigned', 'assignment_request', 'followed_change', 'site_draft_assigned', 'site_draft_approved',
               'site_draft_returned', 'absence_alert', 'import_batch', 'record_created', 'record_status_changed', 'record_approved', 'record_deleted',
               'approval_due', 'sla_escalation', 'bi_dataset_changed']::text[]
$$;

-- Queue the event for every destination that listens to it. Never raises into the caller: an emit failure must not stop a data change.
CREATE OR REPLACE FUNCTION bi_dataset_changed_emit(p_dataset text) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE d record; pl jsonb; did uuid; k text := 'bi_dataset_changed';
BEGIN
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'bi_feed' THEN RAISE EXCEPTION 'not the bi_feed job' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule: the named signed job
  IF p_dataset IS NULL OR p_dataset !~ '^[a-z][a-z0-9_.:-]{0,79}$' THEN RAISE EXCEPTION 'bi feed: not a dataset key' USING ERRCODE = 'check_violation'; END IF;
  IF NOT public.outbound_enabled_now() THEN RETURN; END IF;
  IF NOT coalesce((public.bi_feed_cfg() ->> 'enabled')::boolean, false) THEN RETURN; END IF;
  BEGIN
    pl := jsonb_build_object('event', k, 'dataset', p_dataset, 'at', clock_timestamp(), 'link', '/bi/datasets/' || p_dataset);
    FOR d IN SELECT * FROM public.outbound_destinations WHERE active AND archived_at IS NULL AND k = ANY (events) LOOP
      did := NULL;
      INSERT INTO public.outbound_deliveries (destination_id, event, notification_id, payload) VALUES (d.id, k, gen_random_uuid(), pl) RETURNING id INTO did;
      IF d.kind = 'email' THEN
        PERFORM public.mail_enqueue_internal('outbound.event', d.target, NULL, left(p_dataset || ': ' || k, 200), p_dataset || ': ' || k || E'\n' || (pl ->> 'link'),
          'outbound:' || did::text, false, jsonb_build_object('outbound_delivery', did));
        UPDATE public.outbound_deliveries SET status = 'sent', attempts = 1, sent_at = now() WHERE id = did;
      END IF;
    END LOOP;
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['outbound_event_kinds()', 'bi_dataset_changed_emit(text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION bi_dataset_changed_emit(text) TO pmis_app;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('bi_feed_applied', 'workflow', NULL,
        jsonb_build_object('event_kind', 'bi_dataset_changed', 'emit', 'bi_dataset_changed_emit', 'engine', 'outbound'),
        'BI dataset-changed event kind on the existing outbound engine (migration 1841).');
