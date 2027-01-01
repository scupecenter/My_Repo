-- 9999993_escalation_retention_scheduler (PR11, items 339+341+343+344; audit 2026-12-28).
-- Mirror: db/sql/9999993_escalation_retention_scheduler.sql (identical).
-- SLA/Escalation one tick, Retention/Legal-Hold dry-run, Unified Job
-- Scheduler state for the 62 job-gate codes. Deletes nothing.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- B. SLA / Escalation engine: one tick over the three existing ladders
--    (sla_escalation_notify 0165, approval_escalation_tick,
--    due_date_escalation_scan 9886), one event ledger with dedupe.
--    The ladders keep their settings; this is the single owner door.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.escalation_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ladder text NOT NULL CHECK (ladder IN ('sla','approval','due_date')),
  tick_at timestamptz NOT NULL DEFAULT now(),
  notices int NOT NULL DEFAULT 0 CHECK (notices >= 0),
  outcome text NOT NULL CHECK (outcome IN ('running','ok','skipped_no_function','skipped_disabled','failed')),
  detail text,
  dedupe_key text NOT NULL UNIQUE
);
ALTER TABLE public.escalation_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.escalation_events FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='escalation_events' AND policyname='rls_seed_write') THEN
    EXECUTE 'CREATE POLICY rls_seed_write ON public.escalation_events FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.escalation_events FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.escalation_engine_tick()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE
  -- Column 4 is the exact identity signature: to_regprocedure matches
  -- argument types exactly, so probing 'approval_escalation_tick()'
  -- never matches approval_escalation_tick(timestamptz DEFAULT now())
  -- and the ladder was silently skipped_no_function (API shard 1).
  ladders CONSTANT text[][] := ARRAY[
    ['sla','sla_escalation_notify','sla_escalation','sla_escalation_notify()'],
    ['approval','approval_escalation_tick','approval_escalation','approval_escalation_tick(timestamptz)'],
    ['due_date','due_date_escalation_scan','task_due','due_date_escalation_scan(timestamptz)']];
  i int; n int; result jsonb := '{}'::jsonb; bucket text; claim_id uuid;
  enabled boolean;
BEGIN
  -- one tick per minute bucket: a second caller in the same minute is a
  -- no-op, so the daily pass and an hourly pass can never double-notify
  -- beyond each ladder's own per-person dedupe.
  bucket := to_char(now(), 'YYYY-MM-DD"T"HH24:MI');
  FOR i IN 1 .. array_length(ladders, 1) LOOP
    -- the registry switch still decides (approval_escalation is seeded
    -- OFF fail-closed); this door never bypasses job_enabled. The
    -- disabled/missing checks run BEFORE the bucket claim, so enabling
    -- a ladder takes effect in the same minute instead of being
    -- swallowed by a skipped claim.
    -- Dynamic call: a static reference would fail to parse on a
    -- database where job_enabled has not landed yet, guard or not.
    enabled := true;
    IF to_regprocedure('public.job_enabled(text)') IS NOT NULL THEN
      EXECUTE 'SELECT coalesce(public.job_enabled($1), false)'
        INTO enabled USING ladders[i][3];
    END IF;
    IF NOT enabled THEN
      result := result || jsonb_build_object(ladders[i][1], 'skipped_disabled');
      CONTINUE;
    END IF;
    IF to_regprocedure('public.' || ladders[i][4]) IS NULL THEN
      result := result || jsonb_build_object(ladders[i][1], 'skipped_no_function');
      CONTINUE;
    END IF;
    INSERT INTO public.escalation_events (ladder, outcome, dedupe_key)
    VALUES (ladders[i][1], 'running', ladders[i][1] || ':' || bucket)
    ON CONFLICT (dedupe_key) DO NOTHING
    RETURNING id INTO claim_id;
    IF claim_id IS NULL THEN
      result := result || jsonb_build_object(ladders[i][1], 'duplicate_bucket');
      CONTINUE;
    END IF;
    BEGIN
      EXECUTE format('SELECT public.%I()', ladders[i][2]) INTO n;
      UPDATE public.escalation_events
         SET outcome = 'ok', notices = coalesce(n, 0) WHERE id = claim_id;
      result := result || jsonb_build_object(ladders[i][1], coalesce(n, 0));
    EXCEPTION WHEN OTHERS THEN
      -- The subtransaction rollback also undid the claim insert, so
      -- record the failure as its own row (same dedupe key) instead
      -- of updating a row that no longer exists.
      INSERT INTO public.escalation_events
        (ladder, outcome, detail, dedupe_key)
      VALUES (ladders[i][1], 'failed', left(SQLERRM, 500),
              ladders[i][1] || ':' || bucket)
      ON CONFLICT (dedupe_key) DO UPDATE
        SET outcome = 'failed', detail = EXCLUDED.detail;
      result := result || jsonb_build_object(ladders[i][1], 'failed');
    END;
  END LOOP;
  RETURN result;
END $$;

-- =====================================================================
-- C. Retention / Legal Hold: dry-run before any purge or user delete.
--    Deletes nothing. users (605 FK-in) gets a per-table row census.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.retention_policies (
  table_name text PRIMARY KEY CHECK (table_name ~ '^[a-z][a-z0-9_]{1,62}$'),
  retention_class text NOT NULL
    CHECK (retention_class IN ('keep','archive_then_purge','purge','legal_hold_only')),
  retain_days int CHECK (retain_days IS NULL OR retain_days >= 0),
  owner_note text NOT NULL DEFAULT '',
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.retention_policies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.retention_policies FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='retention_policies' AND policyname='rls_seed_write') THEN
    EXECUTE 'CREATE POLICY rls_seed_write ON public.retention_policies FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.retention_policies FROM PUBLIC;
INSERT INTO public.retention_policies (table_name, retention_class, owner_note) VALUES
  ('users','legal_hold_only','605 FK-in: user_delete_dry_run first, never hard-delete blind'),
  ('audit_log','keep','audit preservation; archive copy exists'),
  ('automation_event_outbox','archive_then_purge','done/dead rows only, after replay window'),
  ('escalation_events','archive_then_purge','engine ledger'),
  ('record_lineage_edges','keep','lineage is evidence')
ON CONFLICT (table_name) DO NOTHING;

CREATE OR REPLACE FUNCTION public.entity_under_legal_hold(p_kind text, p_id text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE held boolean := false;
BEGIN
  IF to_regclass('public.legal_holds') IS NOT NULL THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.legal_holds h '
      'WHERE h.released_at IS NULL AND '
      '(($2 = ''file'' AND h.file_id::text = $1) OR ($2 = ''site'' AND h.site_id::text = $1)))'
      INTO held USING p_id, p_kind;
  END IF;
  RETURN coalesce(held, false);
END $$;

-- Dry-run census for deleting one user: every FK child column that
-- points at users, with its delete action and live row count.
CREATE OR REPLACE FUNCTION public.user_delete_dry_run(p_user uuid)
RETURNS TABLE (child_table text, child_column text, on_delete text, rows_referencing bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; n bigint;
BEGIN
  FOR r IN
    SELECT c.relname AS child, a.attname AS col,
           CASE k.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT'
                WHEN 'n' THEN 'SET NULL' ELSE 'NO ACTION' END AS act
      FROM pg_constraint k
      JOIN pg_class c ON c.oid = k.conrelid
      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
     WHERE k.contype = 'f' AND k.confrelid = 'public.users'::regclass
       AND cardinality(k.conkey) = 1
     ORDER BY c.relname, a.attname
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I = $1', r.child, r.col)
      INTO n USING p_user;
    child_table := r.child; child_column := r.col; on_delete := r.act;
    rows_referencing := n; RETURN NEXT;
  END LOOP;
END $$;

-- Dry-run for a retention purge of one table: eligible / held / blocked.
CREATE OR REPLACE FUNCTION public.retention_dry_run(p_table text, p_before timestamptz)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE pol record; ts_col text; eligible bigint; total bigint;
BEGIN
  IF to_regclass('public.' || p_table) IS NULL THEN
    RAISE EXCEPTION 'retention_dry_run: unknown table %', p_table;
  END IF;
  SELECT * INTO pol FROM public.retention_policies WHERE table_name = p_table;
  SELECT column_name INTO ts_col FROM information_schema.columns
   WHERE table_schema='public' AND table_name=p_table
     AND column_name IN ('deleted_at','archived_at','retention_until','created_at')
   ORDER BY CASE column_name WHEN 'deleted_at' THEN 1 WHEN 'archived_at' THEN 2
            WHEN 'retention_until' THEN 3 ELSE 4 END LIMIT 1;
  EXECUTE format('SELECT count(*) FROM public.%I', p_table) INTO total;
  IF ts_col IS NULL THEN
    RETURN jsonb_build_object('table', p_table, 'rows_total', total,
      'eligible', 0, 'blocked_reason', 'no retention timestamp column',
      'policy', coalesce(pol.retention_class, 'unregistered: owner decision required'));
  END IF;
  EXECUTE format('SELECT count(*) FROM public.%I WHERE %I IS NOT NULL AND %I < $1',
                 p_table, ts_col, ts_col) INTO eligible USING p_before;
  RETURN jsonb_build_object('table', p_table, 'rows_total', total,
    'timestamp_column', ts_col, 'eligible', eligible,
    'policy', coalesce(pol.retention_class, 'unregistered: owner decision required'),
    'dry_run_only', true);
END $$;

-- =====================================================================
-- D. Unified Job Scheduler state: one row per registry code (the 62
--    codes of job-gate.ts), atomic claim with lease, completion with
--    exponential backoff. The TS wheel (unified-scheduler.ts) is the
--    only timer; gated() in job-gate.ts remains the registry switch.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.job_schedule_state (
  code text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,60}$'),
  handler text NOT NULL DEFAULT '',
  interval_seconds int NOT NULL DEFAULT 3600 CHECK (interval_seconds >= 10),
  next_run_at timestamptz NOT NULL DEFAULT now(),
  lease_until timestamptz,
  attempts int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  last_outcome text CHECK (last_outcome IS NULL
    OR last_outcome IN ('ok','failed','skipped_locked','skipped_disabled')),
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.job_schedule_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.job_schedule_state FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='job_schedule_state' AND policyname='rls_seed_write') THEN
    EXECUTE 'CREATE POLICY rls_seed_write ON public.job_schedule_state FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.job_schedule_state FROM PUBLIC;
INSERT INTO public.job_schedule_state (code) VALUES
  ('daily'),('notification_policy'),('daily_digest'),('weekly_digest'),
  ('approval_digest'),('sla_escalation'),('contractor_alerts'),
  ('dashboard_snapshot'),('calendar_year_reset'),('alert_rules'),
  ('link_triggers'),('module_no_grants'),('expiry_radar'),
  ('template_change_notice'),('automation_flows'),('sales_readiness'),
  ('security_alerts'),('backup_check'),('historical_waiver_expire'),
  ('daily_plan'),('log_purge'),('client_setup_overdue'),
  ('integrity_chain'),('storage_purge'),('malware_rescan'),('mail_send'),
  ('web_push'),('outbound_send'),('inbound_retry'),('document_text_index'),
  ('document_ocr'),('import_batch_resume'),('export_schedules'),
  ('weather_refresh'),('data_reset_cooloff'),('ai_retention'),('pmo_ticks'),
  ('ai_ask_memory'),('pmo_report_schedules'),('task_due'),('ext_sync'),
  ('jira_sync'),('erp_sync'),('approval_escalation'),('m365_files'),
  ('notifications_retention'),('zoom_sync'),
  ('ai_semantic_ingest_documents'),('ai_semantic_ingest_messages'),
  ('ai_semantic_ingest_mail'),('ai_semantic_ingest_calendar'),
  ('ai_semantic_ingest_dashboards'),('ai_semantic_tombstones'),
  ('ai_visual_retention'),('ai48_triggers'),('steering_committee'),
  ('automation_event_bus'),('automation_reliability'),
  ('connector_maintenance'),('durable_jobs'),('absence_delegation'),
  ('connector_self_healing'),('silent_failure_monitor'),
  ('field_assignment_lifecycle')
ON CONFLICT (code) DO NOTHING;

CREATE OR REPLACE FUNCTION public.job_claim(
  p_code text, p_lease_seconds int DEFAULT 1800, p_interval_seconds int DEFAULT NULL)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE claimed boolean;
BEGIN
  INSERT INTO public.job_schedule_state (code, interval_seconds)
  VALUES (p_code, greatest(coalesce(p_interval_seconds, 3600), 10))
  ON CONFLICT (code) DO UPDATE
    SET interval_seconds = greatest(coalesce(p_interval_seconds, job_schedule_state.interval_seconds), 10);
  UPDATE public.job_schedule_state
     SET lease_until = now() + make_interval(secs => greatest(p_lease_seconds, 10)),
         updated_at = now()
   WHERE code = p_code
     AND (lease_until IS NULL OR lease_until < now())
     AND (last_outcome IS DISTINCT FROM 'failed' OR next_run_at <= now())
  RETURNING true INTO claimed;
  RETURN coalesce(claimed, false);
END $$;

CREATE OR REPLACE FUNCTION public.job_complete(
  p_code text, p_outcome text, p_error text DEFAULT NULL)
RETURNS timestamptz LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE nxt timestamptz; att int;
BEGIN
  SELECT attempts INTO att FROM public.job_schedule_state WHERE code = p_code;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'job_complete: unknown job code % (claim first)', p_code;
  END IF;
  att := CASE WHEN p_outcome = 'ok' THEN 0 ELSE coalesce(att, 0) + 1 END;
  UPDATE public.job_schedule_state SET
    attempts = att,
    last_outcome = p_outcome,
    last_error = left(p_error, 500),
    lease_until = NULL,
    next_run_at = CASE WHEN p_outcome = 'ok'
      THEN now() + make_interval(secs => interval_seconds)
      ELSE now() + make_interval(secs =>
        least(86400, 60 * (2 ^ least(att, 10))::int
              + (abs(hashtext(p_code)) % 300))) END,
    updated_at = now()
   WHERE code = p_code
  RETURNING next_run_at INTO nxt;
  RETURN nxt;
END $$;

-- The definer doors write their own state tables as sham_definer
-- (BYPASSRLS, but table grants are still required). The API connects as
-- sham_app since the 8853 rename: granting EXECUTE only to the pmis_app
-- alias left escalation_engine_tick permission-denied for the real
-- caller, so the unified tick silently returned 0 (API shard 1 job
-- 162452091819). Grant both names where the roles exist; owner prefers
-- sham_definer.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.escalation_events,
      public.job_schedule_state TO sham_definer;
    GRANT SELECT ON public.retention_policies TO sham_definer;
    IF to_regclass('public.legal_holds') IS NOT NULL THEN
      GRANT SELECT ON public.legal_holds TO sham_definer;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    GRANT SELECT, INSERT, UPDATE ON public.escalation_events,
      public.job_schedule_state TO pmis_definer;
    GRANT SELECT ON public.retention_policies TO pmis_definer;
    IF to_regclass('public.legal_holds') IS NOT NULL THEN
      GRANT SELECT ON public.legal_holds TO pmis_definer;
    END IF;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'escalation_engine_tick()',
    'entity_under_legal_hold(text,text)',
    'user_delete_dry_run(uuid)',
    'retention_dry_run(text,timestamptz)',
    'job_claim(text,int,int)',
    'job_complete(text,text,text)'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    ELSIF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
  END LOOP;
END $$;

-- Data-reset classification (docs/ops/data-reset.md): the engine ledger, the retention policies and the scheduler state are configuration/log, kept like job_registry/job_runs.
-- KEEP, added to the keep list of data_reset_plan() in place
-- (tolerant idempotent patch, the 99999981 pattern). Without this the
-- reset refuses: tables without a decision (legal-hold test, shard 3).
DO $$ DECLARE def text; t text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  FOREACH t IN ARRAY ARRAY['escalation_events', 'retention_policies', 'job_schedule_state'] LOOP
    IF position('''' || t || '''' IN def) = 0
       AND position('''data_reset_marker''' IN def) > 0 THEN
      def := replace(def, '''data_reset_marker''',
                     '''data_reset_marker'', ''' || t || '''');
    END IF;
  END LOOP;
  EXECUTE def;
END $$;

-- The reset role needs its right on the classified tables (shard 3:
-- 'the reset role has no right on ... grant it in the migration that
-- classified them'); SELECT, UPDATE like the 99999983 registries.
DO $$ DECLARE t text; r text; BEGIN
  FOREACH t IN ARRAY ARRAY['escalation_events', 'retention_policies', 'job_schedule_state'] LOOP
    FOREACH r IN ARRAY ARRAY['sham_reset_owner','pmis_reset_owner'] LOOP
      IF to_regclass('public.' || t) IS NOT NULL
         AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
        EXECUTE format('GRANT SELECT, UPDATE ON public.%I TO %I', t, r);
      END IF;
    END LOOP;
  END LOOP;
END $$;
