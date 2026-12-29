-- 99999983_rls_fk_closure (PR10 #4530, items 337+338; audit 2026-12-28).
-- Mirror: db/sql/99999983_rls_fk_closure.sql (byte-identical).
-- Closure pass over the live catalogue (every migration file in the tree
-- was read locally for this audit; the runtime catalogue is the authority,
-- so dynamic DO-block tables/policies are covered too):
--   1. FORCE ROW LEVEL SECURITY on every public table, with a correct
--      policy created first where none exists (region shape, global-row
--      shape, or signed-session shape). No table is left policy-less.
--   2. A fixed foreign key for every typed *_id column whose target is
--      (reporter_id binds to users: support_ticket_create writes
--      app_actor() into it, migration 9704; weak-component review in
--      docs/reference/weak-components.json)
--      unambiguous (explicit map first, then singular/plural table with a
--      single-column id primary key of the same type): NOT VALID first,
--      VALIDATEd when the orphan count is zero, left NOT VALID with a
--      report row otherwise. Polymorphic columns stay with the entity
--      registry guard (9999992), never a guessed FK.
--   3. A classification registry for every table (isolated / hub / leaf /
--      linked) and a column-class census (text *_id, *_ref, *_by), so the
--      isolated/other counts are read from data, not asserted.
--   4. entity_link_registry: every *_id column still without a fixed FK
--      after step 2, registered with its disposition and reason, so the
--      count of unqualified columns without constraint or registration
--      is zero by construction and proven by the self-check.
--   5. CHECK closure for the remaining provably-safe classes (latitude,
--      longitude, port, *_count, *_bytes): NOT VALID first, validated
--      only when existing rows satisfy the rule, violations reported in
--      check_closure_report instead of guessed or deleted.
-- No row is deleted or edited; no permission is widened.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- 1. RLS closure: policy where missing, FORCE everywhere.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.rls_closure_report()
RETURNS TABLE (table_name text, rls_enabled boolean, rls_forced boolean,
               policy_count bigint, verdict text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity,
         count(p.polname),
         CASE WHEN c.relforcerowsecurity AND count(p.polname) > 0 THEN 'closed'
              WHEN count(p.polname) = 0 THEN 'no policy'
              ELSE 'force pending' END
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    LEFT JOIN pg_policy p ON p.polrelid = c.oid
   WHERE c.relkind IN ('r', 'p')
   GROUP BY c.relname, c.relrowsecurity, c.relforcerowsecurity
   ORDER BY 5, 1
$$;

-- Explicit system-job path for tables with no region column. A background
-- job runs with a signed context and no person (jobContext in
-- apps/api/src/common/context.ts, applied by JobRunsService.context in
-- apps/api/src/jobs/job-runs.service.ts through app_begin, migration 068):
-- via = 'job', a job name, and no user, so app_has_session() is false for
-- it (no regions are derived for a person-less context) and the closure
-- policy below would refuse the job outright. This predicate reads ONLY
-- the MAC-verified context (app_ctx, 068): a user session is signed as
-- via = 'manual'/'api' with a user id, and pmis_app cannot forge app.ctx
-- or its MAC, so no user gains anything from this path. The migration/seed
-- role keeps app_is_seeding(); definer tick functions are unaffected.
CREATE OR REPLACE FUNCTION public.app_is_system_job() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT c ->> 'via' = 'job'
                     AND nullif(c ->> 'job', '') IS NOT NULL
                     AND nullif(c ->> 'u', '') IS NULL
                   FROM (SELECT public.app_ctx() AS c) x), false)
$$;

DO $$
DECLARE
  t record; read_expr text; write_expr text;
  made int := 0; forced int := 0;
BEGIN
  FOR t IN
    SELECT c.relname AS name,
           EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = c.oid AND a.attname = 'region_id'
                      AND format_type(a.atttypid, a.atttypmod) IN ('integer', 'smallint')
                      AND a.attnum > 0 AND NOT a.attisdropped) AS has_region,
           EXISTS (SELECT 1 FROM pg_attribute a
                    WHERE a.attrelid = c.oid AND a.attname = 'is_global'
                      AND format_type(a.atttypid, a.atttypmod) = 'boolean'
                      AND a.attnum > 0 AND NOT a.attisdropped) AS has_global,
           EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = c.oid) AS has_policy,
           c.relforcerowsecurity AS is_forced
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
     WHERE c.relkind IN ('r', 'p')
     ORDER BY c.relname
  LOOP
    IF NOT t.has_policy THEN
      IF t.has_region AND t.has_global THEN
        read_expr  := 'public.app_is_seeding() OR public.app_region_read(is_global, region_id)';
        write_expr := 'public.app_is_seeding() OR public.app_region_write(is_global, region_id)';
      ELSIF t.has_region THEN
        read_expr  := 'public.app_is_seeding() OR public.app_region_check(region_id)';
        write_expr := read_expr;
      ELSE
        -- No region column: the signed session is the boundary. A
        -- transaction without a verified context (app_begin) sees and
        -- writes nothing; the migration/seed role keeps its path, and a
        -- signed background job (app_is_system_job above) keeps working
        -- instead of being refused for having no person/region context.
        read_expr  := 'public.app_is_seeding() OR public.app_has_session() OR public.app_is_system_job()';
        write_expr := read_expr;
      END IF;
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.name);
      EXECUTE format('CREATE POLICY rls_closure_select ON public.%I FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (%s)',
                     t.name, read_expr);
      EXECUTE format('CREATE POLICY rls_closure_insert ON public.%I FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (%s)',
                     t.name, write_expr);
      EXECUTE format('CREATE POLICY rls_closure_update ON public.%I FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (%s) WITH CHECK (%s)',
                     t.name, write_expr, write_expr);
      EXECUTE format('CREATE POLICY rls_closure_delete ON public.%I FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (%s)',
                     t.name, write_expr);
      made := made + 1;
    END IF;
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.name);
    IF NOT t.is_forced THEN
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t.name);
      forced := forced + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'rls closure: policies created for % tables, FORCE applied to % tables', made, forced;
END $$;

-- =====================================================================
-- 2. FK closure for typed *_id columns without a foreign key.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.fk_closure_report (
  child_table text NOT NULL,
  child_column text NOT NULL,
  parent_table text NOT NULL,
  orphans bigint NOT NULL,
  validated boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_table, child_column)
);
ALTER TABLE public.fk_closure_report ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fk_closure_report FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'fk_closure_report' AND policyname = 'rls_closure_select') THEN
    EXECUTE 'CREATE POLICY rls_closure_select ON public.fk_closure_report FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding() OR public.app_has_session() OR public.app_is_system_job())';
    EXECUTE 'CREATE POLICY rls_closure_insert ON public.fk_closure_report FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_update ON public.fk_closure_report FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_delete ON public.fk_closure_report FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.fk_closure_report FROM PUBLIC;

DO $$
DECLARE
  d record; n bigint; cname text;
  added int := 0; validated int := 0; held int := 0;
  -- Polymorphic / ambiguous columns: guarded by the entity registry
  -- (9999992) or by their writing door, never a guessed FK target.
  polymorphic CONSTANT text[] := ARRAY[
    'entity_id', 'record_id', 'target_id', 'subject_id', 'owner_id',
    'ref_id', 'session_id', 'batch_id', 'register_entity_id',
    'procurement_entity_id', 'parent_id', 'source_id', 'object_id'];
BEGIN
  FOR d IN
    WITH cols AS (
      SELECT c.relname AS child, a.attname AS col,
             format_type(a.atttypid, a.atttypmod) AS typ
        FROM pg_class c
        JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE c.relkind IN ('r', 'p')
         AND a.attname LIKE '%\_id'
         AND format_type(a.atttypid, a.atttypmod) IN
             ('uuid', 'bigint', 'integer', 'smallint')
         AND NOT EXISTS (
           SELECT 1 FROM pg_constraint k
            WHERE k.contype = 'f' AND k.conrelid = c.oid
              AND a.attnum = ANY (k.conkey))
    ),
    mapped AS (
      SELECT child, col, typ,
             CASE col
               WHEN 'region_id' THEN 'regions'
               WHEN 'site_id' THEN 'sites'
               WHEN 'project_id' THEN 'projects'
               WHEN 'portfolio_id' THEN CASE WHEN child LIKE 'pmo\_%' THEN 'pmo_portfolios' WHEN child IN ('portfolio_sites','portfolio_status_updates') THEN 'portfolios' ELSE NULL END
               WHEN 'user_id' THEN 'users'
               WHEN 'actor_id' THEN 'users'
               WHEN 'reporter_id' THEN 'users'
               WHEN 'task_id' THEN 'task_instances'
               WHEN 'steering_submission_id' THEN 'steering_submissions'
               WHEN 'steering_decision_id' THEN 'steering_decisions'
               ELSE NULL
             END AS parent
        FROM cols
    )
    SELECT m.child, m.col, m.typ,
           coalesce(m.parent, cand.relname) AS parent
      FROM mapped m
      LEFT JOIN LATERAL (
        SELECT c2.relname
          FROM pg_class c2
          JOIN pg_namespace ns2 ON ns2.oid = c2.relnamespace AND ns2.nspname = 'public'
         WHERE c2.relkind IN ('r', 'p')
           AND c2.relname IN (left(m.col, length(m.col) - 3),
                              left(m.col, length(m.col) - 3) || 's',
                              left(m.col, length(m.col) - 3) || 'es',
                              CASE WHEN left(m.col, length(m.col) - 3) LIKE '%y'
                                   THEN left(m.col, length(m.col) - 4)
                                        || 'ies' END)
           AND c2.relname <> m.child
         ORDER BY (c2.relname = left(m.col, length(m.col) - 3) || 's') DESC
         LIMIT 1
      ) cand ON m.parent IS NULL
     WHERE NOT (m.col = ANY (polymorphic))
     ORDER BY m.child, m.col
  LOOP
    CONTINUE WHEN d.parent IS NULL;
    CONTINUE WHEN to_regclass('public.' || d.parent) IS NULL;
    -- Parent must carry a single-column id primary key of the same type.
    CONTINUE WHEN NOT EXISTS (
      SELECT 1
        FROM pg_constraint k
        JOIN pg_attribute pa ON pa.attrelid = k.conrelid AND pa.attnum = k.conkey[1]
       WHERE k.contype = 'p'
         AND k.conrelid = ('public.' || d.parent)::regclass
         AND cardinality(k.conkey) = 1
         AND pa.attname = 'id'
         AND format_type(pa.atttypid, pa.atttypmod) = d.typ);
    cname := left(d.child || '_' || d.col, 48) || '_' ||
             substr(md5(d.child || '.' || d.col), 1, 8) || '_fk';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k
      WHERE k.conrelid = ('public.' || d.child)::regclass AND k.conname = cname);
    EXECUTE format(
      'SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL '
      'AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.id = ch.%I)',
      d.child, d.col, d.parent, d.col) INTO n;
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) '
      'REFERENCES public.%I (id) NOT VALID',
      d.child, cname, d.col, d.parent);
    added := added + 1;
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', d.child, cname);
      validated := validated + 1;
    ELSE
      held := held + 1;
      RAISE NOTICE 'fk closure %.% -> %: % orphan row(s), left NOT VALID (new rows checked)',
        d.child, d.col, d.parent, n;
    END IF;
    INSERT INTO public.fk_closure_report
      (child_table, child_column, parent_table, orphans, validated)
    VALUES (d.child, d.col, d.parent, n, n = 0)
    ON CONFLICT (child_table, child_column) DO UPDATE
      SET parent_table = EXCLUDED.parent_table, orphans = EXCLUDED.orphans,
          validated = EXCLUDED.validated, recorded_at = now();
  END LOOP;
  RAISE NOTICE 'fk closure: % added, % validated clean, % held NOT VALID with orphans',
    added, validated, held;
END $$;

-- =====================================================================
-- 3. Classification registry: every table, by its live FK graph class;
--    column-class census for text *_id / *_ref / *_by.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.entity_table_classification (
  table_name text PRIMARY KEY,
  class text NOT NULL CHECK (class IN ('isolated', 'hub', 'leaf', 'linked')),
  fk_out int NOT NULL DEFAULT 0,
  fk_in int NOT NULL DEFAULT 0,
  classified_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.entity_table_classification ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entity_table_classification FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'entity_table_classification' AND policyname = 'rls_closure_select') THEN
    EXECUTE 'CREATE POLICY rls_closure_select ON public.entity_table_classification FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding() OR public.app_has_session() OR public.app_is_system_job())';
    EXECUTE 'CREATE POLICY rls_closure_insert ON public.entity_table_classification FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_update ON public.entity_table_classification FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_delete ON public.entity_table_classification FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.entity_table_classification FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.entity_table_classification_refresh()
RETURNS int LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  INSERT INTO public.entity_table_classification (table_name, class, fk_out, fk_in)
  SELECT c.relname,
         CASE WHEN coalesce(o.n, 0) = 0 AND coalesce(i.n, 0) = 0 THEN 'isolated'
              WHEN coalesce(i.n, 0) >= 10 THEN 'hub'
              WHEN coalesce(o.n, 0) > 0 AND coalesce(i.n, 0) = 0 THEN 'leaf'
              ELSE 'linked' END,
         coalesce(o.n, 0), coalesce(i.n, 0)
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    LEFT JOIN (SELECT conrelid, count(*) AS n FROM pg_constraint
                WHERE contype = 'f' GROUP BY conrelid) o ON o.conrelid = c.oid
    LEFT JOIN (SELECT confrelid, count(*) AS n FROM pg_constraint
                WHERE contype = 'f' GROUP BY confrelid) i ON i.confrelid = c.oid
   WHERE c.relkind IN ('r', 'p')
  ON CONFLICT (table_name) DO UPDATE
    SET class = EXCLUDED.class, fk_out = EXCLUDED.fk_out,
        fk_in = EXCLUDED.fk_in, classified_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  DELETE FROM public.entity_table_classification x
   WHERE to_regclass('public.' || x.table_name) IS NULL;
  RETURN n;
END $$;

SELECT public.entity_table_classification_refresh();

CREATE OR REPLACE FUNCTION public.column_class_census()
RETURNS TABLE (column_class text, columns bigint, tables bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE
           WHEN a.attname LIKE '%\_id'
                AND format_type(a.atttypid, a.atttypmod) IN ('text', 'character varying')
             THEN 'text_id (registry-guarded, no FK possible)'
           WHEN a.attname LIKE '%\_ref' THEN 'ref (declared link / external reference)'
           WHEN a.attname LIKE '%\_by' THEN 'by (actor stamp, users door)'
           WHEN a.attname LIKE '%\_id' THEN 'typed_id'
           ELSE 'other' END,
         count(*), count(DISTINCT c.relname)
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.relkind IN ('r', 'p')
     AND (a.attname LIKE '%\_id' OR a.attname LIKE '%\_ref' OR a.attname LIKE '%\_by')
   GROUP BY 1
   ORDER BY 1
$$;

-- entity_table_classification_refresh runs as sham_definer after install;
-- it writes the classification registry and reads the FK report.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON public.entity_table_classification TO sham_definer;
    GRANT SELECT ON public.fk_closure_report TO sham_definer;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_is_system_job()',
    'rls_closure_report()',
    'entity_table_classification_refresh()',
    'column_class_census()'
  ] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    END IF;
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;

-- Self-check: closure is proven from the catalogue, not asserted.
DO $$
DECLARE bad int;
BEGIN
  SELECT count(*) INTO bad FROM public.rls_closure_report()
   WHERE verdict <> 'closed';
  IF bad > 0 THEN
    RAISE EXCEPTION '9999999: % tables not RLS-closed after the closure pass', bad;
  END IF;
END $$;

-- =====================================================================
-- 4. Link registry: every *_id column without a fixed FK after step 2
--    is registered with disposition + reason (0 unqualified columns
--    without constraint or registration).
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.entity_link_registry (
  child_table text NOT NULL,
  child_column text NOT NULL,
  column_type text NOT NULL,
  disposition text NOT NULL CHECK (disposition IN
    ('registry_guarded', 'text_id_no_fk', 'no_parent_table',
     'parent_no_single_id_pk', 'parent_type_mismatch',
     'self_reference_unconfirmed')),
  parent_table text,
  reason text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_table, child_column)
);
ALTER TABLE public.entity_link_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.entity_link_registry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'entity_link_registry'
      AND policyname = 'rls_closure_select') THEN
    EXECUTE 'CREATE POLICY rls_closure_select ON public.entity_link_registry FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding() OR public.app_has_session() OR public.app_is_system_job())';
    EXECUTE 'CREATE POLICY rls_closure_insert ON public.entity_link_registry FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_update ON public.entity_link_registry FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_delete ON public.entity_link_registry FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.entity_link_registry FROM PUBLIC;

DO $$
DECLARE n int;
BEGIN
  DELETE FROM public.entity_link_registry x
   WHERE EXISTS (
     SELECT 1 FROM pg_class c
       JOIN pg_namespace ns ON ns.oid = c.relnamespace
        AND ns.nspname = 'public'
       JOIN pg_attribute a ON a.attrelid = c.oid
        AND a.attname = x.child_column AND a.attnum > 0
        AND NOT a.attisdropped
       JOIN pg_constraint k ON k.contype = 'f' AND k.conrelid = c.oid
        AND a.attnum = ANY (k.conkey)
      WHERE c.relname = x.child_table)
      OR to_regclass('public.' || x.child_table) IS NULL;
  INSERT INTO public.entity_link_registry
    (child_table, child_column, column_type, disposition, parent_table,
     reason)
  WITH cols AS (
    SELECT c.relname AS child, a.attname AS col,
           format_type(a.atttypid, a.atttypmod) AS typ
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
       AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
       AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p')
       AND a.attname LIKE '%\_id'
       AND NOT EXISTS (
         SELECT 1 FROM pg_constraint k
          WHERE k.contype = 'f' AND k.conrelid = c.oid
            AND a.attnum = ANY (k.conkey))
  ),
  cand AS (
    SELECT cols.child, cols.col, cols.typ,
           CASE cols.col
             WHEN 'region_id' THEN 'regions'
             WHEN 'site_id' THEN 'sites'
             WHEN 'project_id' THEN 'projects'
             WHEN 'portfolio_id' THEN CASE WHEN child LIKE 'pmo\_%' THEN 'pmo_portfolios' WHEN child IN ('portfolio_sites','portfolio_status_updates') THEN 'portfolios' ELSE NULL END
             WHEN 'user_id' THEN 'users'
             WHEN 'actor_id' THEN 'users'
             WHEN 'reporter_id' THEN 'users'
             WHEN 'task_id' THEN 'task_instances'
             WHEN 'steering_submission_id' THEN 'steering_submissions'
             WHEN 'steering_decision_id' THEN 'steering_decisions'
             ELSE (SELECT c2.relname FROM pg_class c2
                     JOIN pg_namespace ns2 ON ns2.oid = c2.relnamespace
                      AND ns2.nspname = 'public'
                    WHERE c2.relkind IN ('r', 'p')
                      AND c2.relname IN
                        (left(cols.col, length(cols.col) - 3),
                         left(cols.col, length(cols.col) - 3) || 's',
                         left(cols.col, length(cols.col) - 3) || 'es',
                         CASE WHEN left(cols.col, length(cols.col) - 3)
                                   LIKE '%y'
                              THEN left(cols.col, length(cols.col) - 4)
                                   || 'ies' END)
                    ORDER BY (c2.relname =
                      left(cols.col, length(cols.col) - 3) || 's') DESC
                    LIMIT 1)
           END AS parent
      FROM cols
  )
  SELECT cand.child, cand.col, cand.typ,
         CASE
           WHEN cand.col IN ('entity_id', 'record_id', 'target_id',
                             'subject_id', 'owner_id', 'ref_id',
                             'session_id', 'batch_id',
                             'register_entity_id',
                             'procurement_entity_id', 'parent_id',
                             'source_id', 'object_id')
             OR (to_regclass('public.polymorphic_ref_registry')
                   IS NOT NULL
                 AND EXISTS (SELECT 1
                               FROM public.polymorphic_ref_registry r
                              WHERE r.child_table = cand.child
                                AND r.id_column = cand.col))
             THEN 'registry_guarded'
           WHEN cand.typ IN ('text', 'character varying')
             THEN 'text_id_no_fk'
           WHEN cand.parent IS NULL
             OR to_regclass('public.' || cand.parent) IS NULL
             THEN 'no_parent_table'
           WHEN cand.parent = cand.child
             THEN 'self_reference_unconfirmed'
           WHEN NOT EXISTS (
             SELECT 1 FROM pg_constraint k
               JOIN pg_attribute pa ON pa.attrelid = k.conrelid
                AND pa.attnum = k.conkey[1]
              WHERE k.contype = 'p'
                AND k.conrelid = ('public.' || cand.parent)::regclass
                AND cardinality(k.conkey) = 1 AND pa.attname = 'id')
             THEN 'parent_no_single_id_pk'
           ELSE 'parent_type_mismatch'
         END,
         cand.parent,
         CASE
           WHEN cand.col IN ('entity_id', 'record_id', 'target_id',
                             'subject_id', 'owner_id', 'ref_id',
                             'session_id', 'batch_id',
                             'register_entity_id',
                             'procurement_entity_id', 'parent_id',
                             'source_id', 'object_id')
             THEN 'polymorphic/ambiguous target: entity registry guard '
                  || '(9999992), never a guessed FK'
           WHEN cand.typ IN ('text', 'character varying')
             THEN 'text identifier: no FK possible, registry/census '
                  || 'guarded (column_class_census)'
           WHEN cand.parent IS NULL
             OR to_regclass('public.' || cand.parent) IS NULL
             THEN 'no parent table confirmed from the schema for this '
                  || 'column name; writing door owns the reference'
           WHEN cand.parent = cand.child
             THEN 'only candidate parent is the table itself; self-'
                  || 'reference not confirmed from the schema'
           ELSE 'candidate parent exists but its single-column id '
                || 'primary key does not match this column type; '
                || 'owner must align types before an FK can bind'
         END
    FROM cand
  ON CONFLICT (child_table, child_column) DO UPDATE
    SET column_type = EXCLUDED.column_type,
        disposition = EXCLUDED.disposition,
        parent_table = EXCLUDED.parent_table,
        reason = EXCLUDED.reason, recorded_at = now();
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE 'entity link registry: % *_id columns without fixed FK '
               'registered with disposition and reason', n;
END $$;

-- =====================================================================
-- 5. CHECK closure, remaining provably-safe classes only.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.check_closure_report (
  table_name text NOT NULL,
  column_name text NOT NULL,
  rule text NOT NULL,
  violations bigint NOT NULL,
  validated boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (table_name, column_name)
);
ALTER TABLE public.check_closure_report ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.check_closure_report FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'check_closure_report'
      AND policyname = 'rls_closure_select') THEN
    EXECUTE 'CREATE POLICY rls_closure_select ON public.check_closure_report FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding() OR public.app_has_session() OR public.app_is_system_job())';
    EXECUTE 'CREATE POLICY rls_closure_insert ON public.check_closure_report FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_update ON public.check_closure_report FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_delete ON public.check_closure_report FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.check_closure_report FROM PUBLIC;

DO $$
DECLARE d record; bad bigint; cname text; added int := 0; held int := 0;
BEGIN
  FOR d IN
    SELECT c.relname AS tbl, a.attname AS col,
           CASE
             WHEN a.attname = 'latitude' OR a.attname LIKE '%\_latitude'
               THEN 'latitude'
             WHEN a.attname = 'longitude' OR a.attname LIKE '%\_longitude'
               THEN 'longitude'
             WHEN a.attname = 'port' OR a.attname LIKE '%\_port'
               THEN 'port'
             ELSE 'nonneg' END AS kind,
           CASE
             WHEN a.attname = 'latitude' OR a.attname LIKE '%\_latitude'
               THEN '-90..90'
             WHEN a.attname = 'longitude' OR a.attname LIKE '%\_longitude'
               THEN '-180..180'
             WHEN a.attname = 'port' OR a.attname LIKE '%\_port'
               THEN '1..65535'
             ELSE '>=0' END AS rule
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
       AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
       AND NOT a.attisdropped
     WHERE c.relkind IN ('r', 'p')
       AND format_type(a.atttypid, a.atttypmod) IN
           ('integer', 'bigint', 'smallint', 'numeric', 'real',
            'double precision')
       AND (a.attname IN ('latitude', 'longitude', 'port')
            OR a.attname LIKE '%\_latitude'
            OR a.attname LIKE '%\_longitude'
            OR a.attname LIKE '%\_port'
            OR a.attname LIKE '%\_count'
            OR a.attname LIKE '%\_bytes')
     ORDER BY c.relname, a.attname
  LOOP
    cname := left(d.tbl || '_' || d.col, 48) || '_'
             || substr(md5(d.tbl || '.' || d.col || '.closure'), 1, 8)
             || '_chk';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k
      WHERE k.conrelid = ('public.' || d.tbl)::regclass
        AND k.conname = cname);
    EXECUTE format(
      'SELECT count(*) FROM public.%I WHERE %I IS NOT NULL AND %s',
      d.tbl, d.col,
      CASE d.kind
        WHEN 'latitude' THEN format('(%I < -90 OR %I > 90)', d.col, d.col)
        WHEN 'longitude' THEN format('(%I < -180 OR %I > 180)', d.col, d.col)
        WHEN 'port' THEN format('(%I < 1 OR %I > 65535)', d.col, d.col)
        ELSE format('%I < 0', d.col) END) INTO bad;
    IF bad = 0 THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%s) NOT VALID',
        d.tbl, cname,
        CASE d.kind
          WHEN 'latitude' THEN format('%I IS NULL OR (%I >= -90 AND %I <= 90)',
                                      d.col, d.col, d.col)
          WHEN 'longitude' THEN format('%I IS NULL OR (%I >= -180 AND %I <= 180)',
                                       d.col, d.col, d.col)
          WHEN 'port' THEN format('%I IS NULL OR (%I >= 1 AND %I <= 65535)',
                                  d.col, d.col, d.col)
          ELSE format('%I IS NULL OR %I >= 0', d.col, d.col) END);
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I',
                     d.tbl, cname);
      added := added + 1;
    ELSE
      held := held + 1;
      RAISE NOTICE 'check closure %.% (%): % violating row(s), '
                   'constraint NOT added (owner decision, reported)',
        d.tbl, d.col, d.rule, bad;
    END IF;
    INSERT INTO public.check_closure_report
      (table_name, column_name, rule, violations, validated)
    VALUES (d.tbl, d.col, d.rule, bad, bad = 0)
    ON CONFLICT (table_name, column_name) DO UPDATE
      SET rule = EXCLUDED.rule, violations = EXCLUDED.violations,
          validated = EXCLUDED.validated, recorded_at = now();
  END LOOP;
  RAISE NOTICE 'check closure: % added+validated, % held with violations',
    added, held;
END $$;

-- Final self-check: 0 *_id columns without FK or registration, and the
-- two new registries are themselves RLS-closed.
DO $$
DECLARE bad int;
BEGIN
  SELECT count(*) INTO bad
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
     AND ns.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0
     AND NOT a.attisdropped
   WHERE c.relkind IN ('r', 'p') AND a.attname LIKE '%\_id'
     AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                      WHERE k.contype = 'f' AND k.conrelid = c.oid
                        AND a.attnum = ANY (k.conkey))
     AND NOT EXISTS (SELECT 1 FROM public.entity_link_registry r
                      WHERE r.child_table = c.relname
                        AND r.child_column = a.attname);
  IF bad > 0 THEN
    RAISE EXCEPTION '9999999: % *_id columns without FK or registration',
      bad;
  END IF;
  SELECT count(*) INTO bad FROM public.rls_closure_report()
   WHERE verdict <> 'closed';
  IF bad > 0 THEN
    RAISE EXCEPTION '9999999: % tables not RLS-closed at end', bad;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.entity_link_registry,
      public.check_closure_report TO sham_definer;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT SELECT ON public.entity_link_registry,
      public.check_closure_report TO sham_app;
  END IF;
END $$;
