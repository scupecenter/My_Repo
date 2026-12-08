-- 9472_record_links_sync_door: door and worker for record_links_sync (grant-gate, tighten-only). No table, no grant to pmis_app, no behaviour change for a record save.
-- Mirror: db/sql/9472_record_links_sync_door.sql (kept identical to prisma/migrations/9472_record_links_sync_door/migration.sql).
--
-- record_links_sync(text, uuid) is a SECURITY DEFINER writer of record_links. Every record save reaches it through two definer triggers, so it cannot require a job.
-- It is split in two: the worker (the body that exists today, whichever migration last defined it, renamed in place) and a door of the old name that only the signed job
-- 'record_links_sync' may call (the 9336 pattern: app_ctx_get reads the context signed by app_begin, never a plain setting). The two triggers call the worker.
-- Nobody but the owner can execute either: REVOKE FROM PUBLIC stays, and pmis_app gets no EXECUTE on them.

DO $$
BEGIN
  IF to_regprocedure('public.record_links_sync_worker(text,uuid)') IS NULL THEN
    ALTER FUNCTION public.record_links_sync(text, uuid) RENAME TO record_links_sync_worker;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION record_links_sync(p_register text, p_entity uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- job gate (P-L2 pattern of 9336): only the signed context of the job 'record_links_sync' may rebuild links by hand; a record save goes through the triggers and the worker
  IF public.app_ctx_get('job_name') IS DISTINCT FROM 'record_links_sync' THEN RAISE EXCEPTION 'record links sync job context required' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.record_links_sync_worker(p_register, p_entity);
END $$;

CREATE OR REPLACE FUNCTION record_links_sync_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'register_links' THEN
    PERFORM public.record_links_sync_worker(coalesce(NEW.register_key, OLD.register_key), NULL);
  ELSE
    PERFORM public.record_links_sync_worker(NULL, NEW.entity_id);
  END IF;
  RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION record_links_gone_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.record_links_sync_worker(NULL, OLD.entity_id);
  RETURN NULL;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_links_sync(text,uuid)', 'record_links_sync_worker(text,uuid)', 'record_links_sync_trg()', 'record_links_gone_trg()'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
END $$;
