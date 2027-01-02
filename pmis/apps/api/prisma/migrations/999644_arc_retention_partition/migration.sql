-- 999644_arc_retention_partition
-- Mirror: db/sql/999644_arc_retention_partition.sql (byte-identical). Additive, safe to repeat.
SELECT set_config('app.region_ids','*',true);

-- ARC-14: retention execution ledger + monthly partition maintenance for
-- the high-growth plain tables. Partitioning an existing populated table
-- is a host maintenance-window operation (docs/ops/arc-retention-partition.md);
-- this door creates/attaches monthly partitions only where the parent is
-- already partitioned (relkind 'p'), and reports the rest, never guessing.
CREATE TABLE IF NOT EXISTS public.retention_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), rule_key text NOT NULL,
  state text NOT NULL DEFAULT 'prepared' CHECK (state IN ('prepared','confirmed','executed','undone','failed')),
  archive_path text, archive_sha256 text, rows_moved bigint NOT NULL DEFAULT 0,
  rows_held bigint NOT NULL DEFAULT 0, grace_until timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(), executed_at timestamptz);
ALTER TABLE public.retention_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.retention_runs FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='retention_runs' AND policyname='rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.retention_runs FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
END $$;
REVOKE ALL ON public.retention_runs FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.partition_maintain(p_months_ahead int DEFAULT 3)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE t text; k "char"; created int:=0; skipped jsonb:='[]'::jsonb; m int; part text; lo date; hi date;
BEGIN
  FOREACH t IN ARRAY ARRAY['system_log','job_runs','notifications','api_perf_samples'] LOOP
    SELECT c.relkind INTO k FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
     WHERE ns.nspname='public' AND c.relname=t;
    IF k IS NULL THEN skipped:=skipped||jsonb_build_object('table',t,'reason','absent'); CONTINUE; END IF;
    IF k<>'p' THEN skipped:=skipped||jsonb_build_object('table',t,'reason','not_partitioned','relkind',k); CONTINUE; END IF;
    FOR m IN 0..greatest(coalesce(p_months_ahead,3),0) LOOP
      lo:=date_trunc('month',now())::date + (m||' months')::interval;
      hi:=lo + interval '1 month';
      part:=t||'_'||to_char(lo,'YYYY_MM');
      IF to_regclass('public.'||part) IS NULL THEN
        EXECUTE format('CREATE TABLE %I.%I PARTITION OF %I.%I FOR VALUES FROM (%L) TO (%L)','public',part,'public',t,lo,hi);
        created:=created+1;
      END IF;
    END LOOP;
  END LOOP;
  RETURN jsonb_build_object('created',created,'skipped',skipped);
END $$;
CREATE OR REPLACE FUNCTION public.retention_run_record(p_rule text,p_state text,p_archive text,p_sha text,p_moved bigint,p_held bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE r public.retention_runs;
BEGIN
  INSERT INTO public.retention_runs(rule_key,state,archive_path,archive_sha256,rows_moved,rows_held,grace_until,executed_at)
  VALUES (p_rule,p_state,p_archive,p_sha,coalesce(p_moved,0),coalesce(p_held,0),
          CASE WHEN p_state='executed' THEN now()+interval '30 days' END,
          CASE WHEN p_state='executed' THEN now() END)
  RETURNING * INTO r;
  RETURN to_jsonb(r);
END $$;
DO $$ DECLARE r text; f text; BEGIN
  FOREACH f IN ARRAY ARRAY['partition_maintain(integer)','retention_run_record(text,text,text,text,bigint,bigint)'] LOOP
    IF to_regprocedure('public.'||f) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO %I', f, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;

