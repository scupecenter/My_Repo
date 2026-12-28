-- 999628_rel25_engine_unification_views (REL-25): one read surface over the
-- five identical record engines (ai48, perf57, plc15, plc22, plc28) and the
-- two steering models, without breaking any existing path: the family
-- tables stay the writers (their _record_save/_transition doors are
-- untouched), engine_records_all / engine_events_all / engine_outbox_all
-- are the unified family-tagged reads, engine_family_counts() proves row
-- parity, and steering_committees_all unions both committee models with an
-- origin column. Physical table merge is one release per family (backlog
-- REL-25 step 5) and is NOT done here; this migration is the union layer
-- that release will fold into.
-- Mirror: db/sql/999628_rel25_engine_unification_views.sql (byte-identical).
-- Views are created only when every family table exists, with
-- security_invoker so each family's row-level security still applies.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE fam text; missing text[] := '{}';
BEGIN
  FOREACH fam IN ARRAY ARRAY['ai48','perf57','plc15','plc22','plc28'] LOOP
    IF to_regclass('public.' || fam || '_records') IS NULL
       OR to_regclass('public.' || fam || '_events') IS NULL
       OR to_regclass('public.' || fam || '_outbox') IS NULL THEN
      missing := missing || fam;
    END IF;
  END LOOP;
  IF cardinality(missing) > 0 THEN
    RAISE NOTICE 'REL-25 engine views skipped, families not landed: %', missing;
    RETURN;
  END IF;
  EXECUTE $v$
    CREATE OR REPLACE VIEW public.engine_records_all
      WITH (security_invoker = true) AS
      SELECT 'ai48'::text AS family, id, item_code, kind, owner_id, project_code,
             region_id, status, title, payload, links, version, idempotency_key,
             due_at, created_at, updated_at, deleted_at FROM public.ai48_records
      UNION ALL
      SELECT 'perf57', id, item_code, kind, owner_id, project_code, region_id,
             status, title, payload, links, version, idempotency_key, due_at,
             created_at, updated_at, deleted_at FROM public.perf57_records
      UNION ALL
      SELECT 'plc15', id, item_code, kind, owner_id, project_code, region_id,
             status, title, payload, links, version, idempotency_key, due_at,
             created_at, updated_at, deleted_at FROM public.plc15_records
      UNION ALL
      SELECT 'plc22', id, item_code, kind, owner_id, project_code, region_id,
             status, title, payload, links, version, idempotency_key, due_at,
             created_at, updated_at, deleted_at FROM public.plc22_records
      UNION ALL
      SELECT 'plc28', id, item_code, kind, owner_id, project_code, region_id,
             status, title, payload, links, version, idempotency_key, due_at,
             created_at, updated_at, deleted_at FROM public.plc28_records
  $v$;
  EXECUTE $v$
    CREATE OR REPLACE VIEW public.engine_events_all
      WITH (security_invoker = true) AS
      SELECT 'ai48'::text AS family, id, record_id, item_code, event, actor_id, payload, created_at FROM public.ai48_events
      UNION ALL SELECT 'perf57', id, record_id, item_code, event, actor_id, payload, created_at FROM public.perf57_events
      UNION ALL SELECT 'plc15', id, record_id, item_code, event, actor_id, payload, created_at FROM public.plc15_events
      UNION ALL SELECT 'plc22', id, record_id, item_code, event, actor_id, payload, created_at FROM public.plc22_events
      UNION ALL SELECT 'plc28', id, record_id, item_code, event, actor_id, payload, created_at FROM public.plc28_events
  $v$;
  EXECUTE $v$
    CREATE OR REPLACE VIEW public.engine_outbox_all
      WITH (security_invoker = true) AS
      SELECT 'ai48'::text AS family, id, record_id, item_code, kind, recipient_id, title, body, link, status, attempts, last_error, created_at, sent_at FROM public.ai48_outbox
      UNION ALL SELECT 'perf57', id, record_id, item_code, kind, recipient_id, title, body, link, status, attempts, last_error, created_at, sent_at FROM public.perf57_outbox
      UNION ALL SELECT 'plc15', id, record_id, item_code, kind, recipient_id, title, body, link, status, attempts, last_error, created_at, sent_at FROM public.plc15_outbox
      UNION ALL SELECT 'plc22', id, record_id, item_code, kind, recipient_id, title, body, link, status, attempts, last_error, created_at, sent_at FROM public.plc22_outbox
      UNION ALL SELECT 'plc28', id, record_id, item_code, kind, recipient_id, title, body, link, status, attempts, last_error, created_at, sent_at FROM public.plc28_outbox
  $v$;
END $$;

CREATE OR REPLACE FUNCTION public.engine_family_counts()
RETURNS TABLE (family text, records bigint, events bigint, outbox_pending bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE fam text; r bigint; e bigint; o bigint;
BEGIN
  FOREACH fam IN ARRAY ARRAY['ai48','perf57','plc15','plc22','plc28'] LOOP
    IF to_regclass('public.' || fam || '_records') IS NULL THEN CONTINUE; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I', fam || '_records') INTO r;
    EXECUTE format('SELECT count(*) FROM public.%I', fam || '_events') INTO e;
    EXECUTE format('SELECT count(*) FROM public.%I WHERE status = ''pending''', fam || '_outbox') INTO o;
    family := fam; records := r; events := e; outbox_pending := o;
    RETURN NEXT;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.engine_family_counts() FROM PUBLIC;

-- Steering: one committee read over both models, origin-tagged. Column
-- sets differ, so the union projects the shared identity through to_jsonb.
DO $$
BEGIN
  IF to_regclass('public.steering_committees') IS NULL
     OR to_regclass('public.plc22_steering_committees') IS NULL THEN
    RAISE NOTICE 'REL-25 steering union skipped: a committee model has not landed';
    RETURN;
  END IF;
  EXECUTE $v$
    CREATE OR REPLACE VIEW public.steering_committees_all
      WITH (security_invoker = true) AS
      SELECT 'steering'::text AS origin, id,
             coalesce(to_jsonb(t) ->> 'name', to_jsonb(t) ->> 'title', id::text) AS name,
             to_jsonb(t) ->> 'status' AS status, to_jsonb(t) AS row_json
        FROM public.steering_committees t
      UNION ALL
      SELECT 'plc22'::text, id,
             coalesce(to_jsonb(t) ->> 'name', to_jsonb(t) ->> 'title', id::text),
             to_jsonb(t) ->> 'status', to_jsonb(t)
        FROM public.plc22_steering_committees t
  $v$;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.engine_family_counts() TO sham_app;
    IF to_regclass('public.engine_records_all') IS NOT NULL THEN
      GRANT SELECT ON public.engine_records_all, public.engine_events_all,
                      public.engine_outbox_all TO sham_app;
    END IF;
    IF to_regclass('public.steering_committees_all') IS NOT NULL THEN
      GRANT SELECT ON public.steering_committees_all TO sham_app;
    END IF;
  END IF;
END $$;
