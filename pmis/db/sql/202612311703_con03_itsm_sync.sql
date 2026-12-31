-- 202612311703_con03_itsm_sync (CON-03): per-connection ITSM queueing,
-- ticket link table, sync-origin skip, pull cursor + apply doors.
-- Mirror: db/sql/202612311703_con03_itsm_sync.sql (byte-identical).

CREATE TABLE IF NOT EXISTS public.itsm_ticket_links (
  connection_key text NOT NULL,
  ticket_id uuid NOT NULL,
  external_id text NOT NULL,
  external_version text,
  last_pushed_hash text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (connection_key, ticket_id),
  UNIQUE (connection_key, external_id));
ALTER TABLE public.itsm_ticket_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.itsm_ticket_links FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer')
     AND NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
       AND tablename='itsm_ticket_links' AND policyname='itsm_links_definer') THEN
    CREATE POLICY itsm_links_definer ON public.itsm_ticket_links
      TO sham_definer USING (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL)) WITH CHECK (public.app_actor() IS NOT NULL OR public.app_is_seeding() OR (public.app_ctx_get('via') = 'job' AND public.app_ctx_get('job_name') IS NOT NULL));
  END IF;
END $$;

-- Sync-written ticket changes are marked so the trigger never echoes them.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             WHERE n.nspname='public' AND c.relname='support_tickets' AND c.relkind IN ('r','p')) THEN
    ALTER TABLE public.support_tickets ADD COLUMN IF NOT EXISTS itsm_origin text;
  END IF;
END $$;

-- CON-03 trigger: one outbox row per ENABLED ITSM connection (never a
-- hard-coded servicenow row), payload carries the ticket fields, and
-- sync-originated writes are skipped.
CREATE OR REPLACE FUNCTION public.itsm_ticket_enqueue() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: trigger-only internal function on support_tickets; enqueues one itsm outbox row per enabled ITSM connection for the triggering ticket.
DECLARE c record;
BEGIN
  IF coalesce(NEW.itsm_origin, '') = 'itsm_sync' THEN RETURN NEW; END IF;
  FOR c IN
      SELECT key FROM public.intfw_connections
      WHERE enabled AND key IN ('servicenow', 'zendesk')
        AND coalesce(config->>'direction', 'two_way') IN ('two_way', 'outbound')
    LOOP
      INSERT INTO public.automation_event_outbox (dedupe_key, source, event, subject, subject_key, consumer)
      VALUES ('itsm:' || c.key || ':' || NEW.id::text || ':' || extract(epoch from clock_timestamp())::bigint::text,
        'itsm', 'ticket_' || lower(TG_OP),
        jsonb_build_object('connection_key', c.key, 'ticket_id', NEW.id, 'op', TG_OP,
          'ref', NEW.ref, 'title', NEW.title, 'body', NEW.body, 'state', NEW.state,
          'priority', NEW.priority, 'category', NEW.category,
          'updated_at', NEW.updated_at),
        'itsm:' || c.key || ':' || NEW.id::text, 'itsm')
      ON CONFLICT DO NOTHING;
  END LOOP;
  RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION public.itsm_link_get(p_key text, p_ticket uuid) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door; reads only the link row for this connection+ticket.
DECLARE v jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object('external_id', external_id, 'external_version', external_version,
           'last_pushed_hash', last_pushed_hash)
    INTO v FROM public.itsm_ticket_links
   WHERE connection_key = p_key AND ticket_id = p_ticket;
  RETURN coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION public.itsm_link_put(
  p_key text, p_ticket uuid, p_external_id text, p_version text, p_hash text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door; upserts only the link row for this connection+ticket.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.itsm_ticket_links (connection_key, ticket_id, external_id, external_version, last_pushed_hash)
  VALUES (p_key, p_ticket, p_external_id, p_version, p_hash)
  ON CONFLICT (connection_key, ticket_id) DO UPDATE
    SET external_id = EXCLUDED.external_id, external_version = EXCLUDED.external_version,
        last_pushed_hash = EXCLUDED.last_pushed_hash, updated_at = now();
  RETURN jsonb_build_object('connection_key', p_key, 'external_id', p_external_id);
END $$;

CREATE OR REPLACE FUNCTION public.itsm_cursor_get(p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door; reads only this connection's pull cursor.
DECLARE v text;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT cursor INTO v FROM public.itsm_sync_state WHERE connection_key = p_key;
  RETURN jsonb_build_object('cursor', v);
END $$;

CREATE OR REPLACE FUNCTION public.itsm_cursor_set(p_key text, p_cursor text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door; advances only this connection's pull cursor.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  INSERT INTO public.itsm_sync_state (connection_key, cursor, last_sync_at)
  VALUES (p_key, p_cursor, now())
  ON CONFLICT (connection_key) DO UPDATE
    SET cursor = EXCLUDED.cursor, last_sync_at = now(), updated_at = now();
  RETURN jsonb_build_object('connection_key', p_key, 'cursor', p_cursor);
END $$;

-- Pull apply: update the LINKED local ticket only, marked itsm_origin so
-- the enqueue trigger skips it (no echo loop). Unlinked external records
-- are reported skipped, never invented locally without a reporter.
CREATE OR REPLACE FUNCTION public.itsm_pull_apply(
  p_key text, p_external_id text, p_title text, p_body text,
  p_state text, p_version text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door; updates only the ticket linked to this external id.
DECLARE v_ticket uuid;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT ticket_id INTO v_ticket FROM public.itsm_ticket_links
   WHERE connection_key = p_key AND external_id = p_external_id;
  IF v_ticket IS NULL THEN
    RETURN jsonb_build_object('applied', false, 'reason', 'unlinked');
  END IF;
  UPDATE public.support_tickets
     SET title = left(coalesce(nullif(p_title, ''), title), 300),
         body = left(coalesce(nullif(p_body, ''), body), 20000),
         state = CASE WHEN p_state IN ('sent','in_progress','resolved','closed')
                      THEN p_state ELSE state END,
         itsm_origin = 'itsm_sync', updated_at = now()
   WHERE id = v_ticket;
  UPDATE public.itsm_ticket_links
     SET external_version = p_version, updated_at = now()
   WHERE connection_key = p_key AND external_id = p_external_id;
  RETURN jsonb_build_object('applied', true, 'ticket_id', v_ticket);
END $$;

-- itsm_record with the real connection key (was hard-coded servicenow).
CREATE OR REPLACE FUNCTION public.itsm_record(p_id uuid, p_ok boolean, p_error text, p_key text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  -- grant-gate: itsm_sync job door; writes only the claimed itsm outbox row and this connection's sync state.
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  UPDATE public.automation_event_outbox SET
    status = CASE WHEN p_ok THEN 'done' WHEN attempts >= 5 THEN 'dead' ELSE 'pending' END,
    last_error = CASE WHEN p_ok THEN NULL ELSE left(p_error,500) END,
    available_at = CASE WHEN p_ok THEN available_at ELSE now() + make_interval(mins => least(60, attempts*5)) END,
    processed_at = CASE WHEN p_ok OR attempts >= 5 THEN now() ELSE processed_at END, updated_at = now()
  WHERE id = p_id AND consumer='itsm';
  INSERT INTO public.itsm_sync_state (connection_key, last_sync_at, last_error, dead_letters)
  VALUES (coalesce(nullif(p_key,''),'servicenow'), now(),
          CASE WHEN p_ok THEN NULL ELSE left(p_error,500) END,
          CASE WHEN p_ok THEN 0 ELSE 1 END)
  ON CONFLICT (connection_key) DO UPDATE SET last_sync_at=now(), last_error=EXCLUDED.last_error,
    dead_letters = public.itsm_sync_state.dead_letters + EXCLUDED.dead_letters, updated_at=now();
  RETURN jsonb_build_object('id', p_id, 'ok', p_ok, 'connection_key', p_key);
END $$;

DO $$
DECLARE f text; r text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'itsm_ticket_enqueue()', 'itsm_link_get(text,uuid)',
    'itsm_link_put(text,uuid,text,text,text)', 'itsm_cursor_get(text)',
    'itsm_cursor_set(text,text)',
    'itsm_pull_apply(text,text,text,text,text,text)',
    'itsm_record(uuid,boolean,text,text)'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','sham_definer'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
