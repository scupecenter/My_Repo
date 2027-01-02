-- 999642_arc_worker_queues_cache
-- Mirror: db/sql/999642_arc_worker_queues_cache.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-10: worker heartbeat registry. ARC-13: one queue census + governance
-- outbox consumer routing into the one automation outbox when present.
-- ARC-22: cache_invalidate NOTIFY triggers on settings/roles/users.
CREATE TABLE IF NOT EXISTS public.worker_instances (
  host text NOT NULL, role text NOT NULL CHECK (role IN ('api','worker','all')),
  version text NOT NULL DEFAULT '', pid int NOT NULL DEFAULT 0,
  started_at timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (host, role, pid));
ALTER TABLE public.worker_instances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.worker_instances FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='worker_instances' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.worker_instances FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.worker_instances FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.worker_heartbeat(p_host text,p_role text,p_version text,p_pid int)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  INSERT INTO public.worker_instances(host,role,version,pid) VALUES (p_host,p_role,coalesce(p_version,''),coalesce(p_pid,0))
  ON CONFLICT (host,role,pid) DO UPDATE SET version=EXCLUDED.version,last_seen=now();
  DELETE FROM public.worker_instances WHERE last_seen < now()-interval '1 day';
  RETURN jsonb_build_object('ok',true,'at',now());
END $$;
CREATE OR REPLACE FUNCTION public.worker_instances_json()
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
  SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object(
    'host',host,'role',role,'version',version,'pid',pid,'started_at',started_at,'last_seen',last_seen,
    'stale',last_seen < now()-interval '90 seconds') ORDER BY role,host),'[]'::jsonb),
    'worker_alive',EXISTS(SELECT 1 FROM public.worker_instances WHERE role IN ('worker','all') AND last_seen>=now()-interval '90 seconds'))
  FROM public.worker_instances $$;
-- ARC-13 census: every known queue table that exists as a plain/partitioned
-- table (relkind r/p only; views are the unified surface, never counted).
CREATE OR REPLACE FUNCTION public.queue_census_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t text; n bigint; items jsonb:='[]'::jsonb;
BEGIN
  FOREACH t IN ARRAY ARRAY['automation_event_outbox','integration_outbox','outbound_deliveries','mail_outbox',
    'ai48_outbox','perf57_outbox','plc15_outbox','plc22_outbox','plc28_outbox','plc_governance_outbox'] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
               WHERE ns.nspname='public' AND c.relname=t AND c.relkind IN ('r','p')) THEN
      EXECUTE format('SELECT count(*) FROM public.%I',t) INTO n;
      items:=items||jsonb_build_object('table',t,'rows',n);
    END IF;
  END LOOP;
  RETURN jsonb_build_object('queues',items);
END $$;
-- ARC-13 consumer: route governance notices to the one automation outbox
-- when its door exists; rows older than 7 days are marked dead (skipped)
-- with an events-ledger row, never silently dropped.
CREATE OR REPLACE FUNCTION public.plc_governance_dispatch(p_limit int DEFAULT 100)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r record; sent int:=0; skipped int:=0;
BEGIN
  IF to_regclass('public.plc_governance_outbox') IS NULL THEN
    RETURN jsonb_build_object('sent',0,'skipped',0,'absent',true); END IF;
  UPDATE public.plc_governance_outbox SET status='dead',attempts=attempts+1
   WHERE status='pending' AND created_at < now()-interval '7 days';
  GET DIAGNOSTICS skipped=ROW_COUNT;
  FOR r IN SELECT * FROM public.plc_governance_outbox
            WHERE status='pending' ORDER BY created_at LIMIT greatest(coalesce(p_limit,100),1) FOR UPDATE SKIP LOCKED LOOP
    IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
      EXECUTE 'SELECT public.automation_emit_event($1,$2,$3,$4)'
        USING 'plc_governance', r.kind,
          jsonb_build_object('ref_id',r.ref_id,'recipient_ref',r.recipient_ref,'title',r.title,'outbox_id',r.id),
          'plc-governance:' || r.id::text;
    END IF;
    UPDATE public.plc_governance_outbox SET status='sent',sent_at=now(),attempts=attempts+1 WHERE id=r.id;
    sent:=sent+1;
  END LOOP;
  RETURN jsonb_build_object('sent',sent,'skipped',skipped);
END $$;
-- ARC-22: one NOTIFY channel; payload is the cache group name only.
CREATE OR REPLACE FUNCTION public.cache_invalidate_notify()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
BEGIN
  PERFORM pg_notify('cache_invalidate', TG_ARGV[0]);
  RETURN NULL;
END $$;
DO $$ DECLARE spec text[]; BEGIN
  FOREACH spec SLICE 1 IN ARRAY ARRAY[['settings','settings'],['user_role_assignments','roles'],
      ['users','users']] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
               WHERE ns.nspname='public' AND c.relname=spec[1] AND c.relkind IN ('r','p')) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS cache_invalidate_%s ON public.%I',spec[2],spec[1]);
      EXECUTE format('CREATE TRIGGER cache_invalidate_%s AFTER INSERT OR UPDATE OR DELETE ON public.%I '
                     'FOR EACH STATEMENT EXECUTE FUNCTION public.cache_invalidate_notify(%L)',spec[2],spec[1],spec[2]);
    END IF;
  END LOOP;
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['worker_heartbeat(text,text,text,integer)','worker_instances_json()','queue_census_json()','plc_governance_dispatch(integer)','cache_invalidate_notify()'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

