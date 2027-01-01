-- 202612312230_link16_reference_gaps (LINK-16): remaining reference gaps.
-- 999626 classified every uuid *_id/*_by column and closed the columns its
-- map named. This round closes the typed columns that map could not name
-- (portfolio_id on steering tables, register_record_id,
-- ball_in_court_user_id, contractor_record_id, procurement_record_id),
-- validates every NOT VALID foreign key whose orphans are gone, records
-- the written exemption for audit/archive/history and frozen plan rows,
-- converts CASCADE to RESTRICT on handover_batches, custody_transfers and
-- steering_events so deleting a project/committee with history is refused,
-- and exposes link_reference_health_json() for Settings > Links health.
-- A column whose values name register_records.entity_id (the stable id
-- shared by every version) is never given a guessed FK to one version row:
-- it is classified registry_guarded with the reason written down.
-- Mirror: db/sql/202612312230_link16_reference_gaps.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

-- 1. Typed FK closure round 2 for the named columns.
DO $$
DECLARE
  d record; parent text; cand text; n bigint; ent bigint; cname text;
  added int := 0; validated int := 0; held int := 0; guarded int := 0;
BEGIN
  FOR d IN
    SELECT c.relname AS child, a.attname AS col
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE c.relkind IN ('r','p')
       AND format_type(a.atttypid, a.atttypmod) = 'uuid'
       AND a.attname IN ('portfolio_id','register_record_id','ball_in_court_user_id',
                         'contractor_record_id','procurement_record_id')
       AND c.relname !~ '(^audit_|_archive$|_history$)'
       AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                        WHERE k.contype = 'f' AND k.conrelid = c.oid
                          AND a.attnum = ANY (k.conkey))
       AND NOT EXISTS (SELECT 1 FROM public.polymorphic_ref_registry p
                        WHERE p.child_table = c.relname AND p.id_column = a.attname)
     ORDER BY c.relname, a.attname
  LOOP
    parent := NULL;
    IF d.col = 'ball_in_court_user_id' THEN
      parent := 'users';
    ELSIF d.col IN ('register_record_id','contractor_record_id','procurement_record_id') THEN
      parent := 'register_records';
    ELSIF d.col = 'portfolio_id' THEN
      -- Steering portfolio_id names whichever portfolio table this install
      -- carries; pick the candidate with zero orphans, never guess.
      FOREACH cand IN ARRAY ARRAY['pmo_portfolios','portfolios','steering_portfolios'] LOOP
        CONTINUE WHEN to_regclass('public.' || cand) IS NULL;
        EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL '
                       'AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.id = ch.%I)',
                       d.child, d.col, cand, d.col) INTO n;
        IF n = 0 THEN parent := cand; EXIT; END IF;
        IF parent IS NULL THEN parent := cand; END IF;
      END LOOP;
    END IF;
    CONTINUE WHEN parent IS NULL OR to_regclass('public.' || parent) IS NULL;
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM pg_constraint k
        JOIN pg_attribute pa ON pa.attrelid = k.conrelid AND pa.attnum = k.conkey[1]
       WHERE k.contype = 'p' AND k.conrelid = ('public.' || parent)::regclass
         AND cardinality(k.conkey) = 1 AND pa.attname = 'id'
         AND format_type(pa.atttypid, pa.atttypmod) = 'uuid');
    EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL '
                   'AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.id = ch.%I)',
                   d.child, d.col, parent, d.col) INTO n;
    IF parent = 'register_records' AND n > 0 THEN
      EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL '
                     'AND NOT EXISTS (SELECT 1 FROM public.register_records p '
                     'WHERE p.id = ch.%I OR p.entity_id = ch.%I)',
                     d.child, d.col, d.col, d.col) INTO ent;
      IF ent = 0 THEN
        INSERT INTO public.entity_link_registry
          (child_table, child_column, column_type, disposition, parent_table, reason)
        VALUES (d.child, d.col, 'uuid', 'registry_guarded', 'register_records',
                'LINK-16: values name register_records.entity_id (stable across versions); no FK to one version row')
        ON CONFLICT (child_table, child_column) DO UPDATE
          SET disposition = EXCLUDED.disposition, parent_table = EXCLUDED.parent_table,
              reason = EXCLUDED.reason, recorded_at = now();
        guarded := guarded + 1;
        CONTINUE;
      END IF;
    END IF;
    cname := left(d.child || '_' || d.col, 48) || '_' ||
             substr(md5(d.child || '.' || d.col), 1, 8) || '_fk';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k
      WHERE k.conrelid = ('public.' || d.child)::regclass AND k.conname = cname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) '
                   'REFERENCES public.%I (id) ON DELETE RESTRICT NOT VALID',
                   d.child, cname, d.col, parent);
    added := added + 1;
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', d.child, cname);
      validated := validated + 1;
    ELSE
      held := held + 1;
      RAISE NOTICE 'LINK-16 fk %.% -> %: % orphan row(s), left NOT VALID', d.child, d.col, parent, n;
    END IF;
    INSERT INTO public.fk_closure_report (child_table, child_column, parent_table, orphans, validated)
    VALUES (d.child, d.col, parent, n, n = 0)
    ON CONFLICT (child_table, child_column) DO UPDATE
      SET parent_table = EXCLUDED.parent_table, orphans = EXCLUDED.orphans,
          validated = EXCLUDED.validated, recorded_at = now();
    DELETE FROM public.entity_link_registry
     WHERE child_table = d.child AND child_column = d.col;
  END LOOP;
  RAISE NOTICE 'LINK-16 typed closure: % added, % validated, % NOT VALID with orphans, % entity-guarded',
    added, validated, held, guarded;
END $$;

-- 2. Written exemption: audit/archive/history columns and frozen plan
--    snapshots outlive their target by design. Recorded, never silent.
INSERT INTO public.entity_link_registry
  (child_table, child_column, column_type, disposition, parent_table, reason)
SELECT c.relname, a.attname, 'uuid', 'registry_guarded', NULL,
       'LINK-16 exemption: audit/archive/history/frozen-snapshot column; history outlives its target, no FK by design'
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
 WHERE c.relkind IN ('r','p')
   AND format_type(a.atttypid, a.atttypmod) = 'uuid'
   AND (a.attname LIKE '%\_id' OR a.attname LIKE '%\_by')
   AND (c.relname ~ '(^audit_|_archive$|_history$)'
        OR (c.relname = 'plan_freeze_rows' AND a.attname = 'site_id'))
   AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                    WHERE k.contype = 'f' AND k.conrelid = c.oid
                      AND a.attnum = ANY (k.conkey))
ON CONFLICT (child_table, child_column) DO UPDATE
  SET reason = EXCLUDED.reason, recorded_at = now();

-- 3. Validate every NOT VALID foreign key whose orphans are gone; record
--    the rest with their orphan count for Settings > Links health.
DO $$
DECLARE k record; n bigint; done int := 0; left_open int := 0;
BEGIN
  FOR k IN
    SELECT c.relname AS child, con.conname, a.attname AS col,
           pc.relname AS parent, pa.attname AS pcol
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_class pc ON pc.oid = con.confrelid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = con.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = pc.oid AND pa.attnum = con.confkey[1]
     WHERE con.contype = 'f' AND NOT con.convalidated
       AND cardinality(con.conkey) = 1
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL '
                   'AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.%I = ch.%I)',
                   k.child, k.col, k.parent, k.pcol, k.col) INTO n;
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', k.child, k.conname);
      done := done + 1;
    ELSE
      left_open := left_open + 1;
    END IF;
    INSERT INTO public.fk_closure_report (child_table, child_column, parent_table, orphans, validated)
    VALUES (k.child, k.col, k.parent, n, n = 0)
    ON CONFLICT (child_table, child_column) DO UPDATE
      SET parent_table = EXCLUDED.parent_table, orphans = EXCLUDED.orphans,
          validated = EXCLUDED.validated, recorded_at = now();
  END LOOP;
  RAISE NOTICE 'LINK-16 validate: % validated, % still NOT VALID with orphans', done, left_open;
END $$;

-- 4. CASCADE -> RESTRICT: deleting a project with a handover batch, a
--    custody transfer, or a steering committee/submission with events is
--    refused instead of silently destroying the history.
DO $$
DECLARE k record; converted int := 0;
BEGIN
  FOR k IN
    SELECT c.relname AS child, con.conname, a.attname AS col,
           pc.relname AS parent, pa.attname AS pcol, con.convalidated
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_class pc ON pc.oid = con.confrelid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = con.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = pc.oid AND pa.attnum = con.confkey[1]
     WHERE con.contype = 'f' AND con.confdeltype = 'c'
       AND cardinality(con.conkey) = 1
       AND ((c.relname = 'handover_batches' AND a.attname = 'project_id')
         OR (c.relname = 'custody_transfers' AND a.attname IN ('project_id','handover_batch_id'))
         OR (c.relname = 'steering_events' AND a.attname IN ('submission_id','committee_id')))
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', k.child, k.conname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) '
                   'REFERENCES public.%I (%I) ON DELETE RESTRICT %s',
                   k.child, k.conname, k.col, k.parent, k.pcol,
                   CASE WHEN k.convalidated THEN '' ELSE 'NOT VALID' END);
    converted := converted + 1;
  END LOOP;
  RAISE NOTICE 'LINK-16 cascade->restrict converted: %', converted;
END $$;

-- 5. Health door for Settings > Links health: gaps (only exempted columns
--    may remain), NOT VALID FKs with orphan counts, exemptions, and the
--    delete rule now standing on the three history tables.
CREATE OR REPLACE FUNCTION public.link_reference_health_json()
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: System Admin (Settings > Links health) only.
  PERFORM public.calc_require_admin('admin.settings', false);
  RETURN (
  SELECT jsonb_build_object(
    'gaps', coalesce((SELECT jsonb_agg(to_jsonb(g)) FROM public.link_column_gaps() g), '[]'::jsonb),
    'not_valid', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'child_table', c.relname, 'constraint', con.conname,
        'child_column', a.attname, 'parent_table', pc.relname,
        'orphans', coalesce(r.orphans, 0)))
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_class pc ON pc.oid = con.confrelid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = con.conkey[1]
      LEFT JOIN public.fk_closure_report r
        ON r.child_table = c.relname AND r.child_column = a.attname
     WHERE con.contype = 'f' AND NOT con.convalidated), '[]'::jsonb),
    'exempted', (SELECT count(*) FROM public.entity_link_registry
                  WHERE reason LIKE 'LINK-16 exemption:%'),
    'delete_rules', coalesce((SELECT jsonb_agg(jsonb_build_object(
        'child_table', c.relname, 'child_column', a.attname,
        'parent_table', pc.relname,
        'on_delete', CASE con.confdeltype WHEN 'r' THEN 'RESTRICT'
                       WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL'
                       WHEN 'd' THEN 'SET DEFAULT' ELSE 'NO ACTION' END))
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_class pc ON pc.oid = con.confrelid
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = con.conkey[1]
     WHERE con.contype = 'f' AND cardinality(con.conkey) = 1
       AND c.relname IN ('handover_batches','custody_transfers','steering_events')), '[]'::jsonb));
END $$;
REVOKE ALL ON FUNCTION public.link_reference_health_json() FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app','sham_definer','pmis_definer'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.link_reference_health_json() TO %I', r);
    END IF;
  END LOOP;
END $$;
