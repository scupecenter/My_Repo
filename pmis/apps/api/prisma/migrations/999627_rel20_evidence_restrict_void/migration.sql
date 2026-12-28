-- 999627_rel20_evidence_restrict_void (REL-20): evidence foreign keys from
-- the core masters stop cascading; O&M tickets/permits/dispatches are
-- voided with a reason instead of hard-deleted; hard delete is refused
-- outside the retention purge. Every conversion is logged.
-- Mirror: db/sql/999627_rel20_evidence_restrict_void.sql (byte-identical).
-- No data is deleted. A converted FK keeps its columns and name; only the
-- delete action changes CASCADE -> RESTRICT, so existing rows (already
-- consistent under the old FK) validate unchanged.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.rel_cascade_conversions (
  child_table text NOT NULL,
  constraint_name text NOT NULL,
  parent_table text NOT NULL,
  converted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_table, constraint_name)
);
ALTER TABLE public.rel_cascade_conversions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rel_cascade_conversions FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'rel_cascade_conversions' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON public.rel_cascade_conversions
      FOR ALL  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'rel_cascade_conversions' AND policyname = 'rls_select') THEN
    CREATE POLICY rls_select ON public.rel_cascade_conversions FOR SELECT  TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (true);
  END IF;
END $$;
REVOKE ALL ON public.rel_cascade_conversions FROM PUBLIC;

DO $$
DECLARE
  f record; child_cols text; parent_cols text; converted int := 0;
BEGIN
  FOR f IN
    SELECT k.conname, ch.relname AS child, pa.relname AS parent, k.oid AS con_oid
      FROM pg_constraint k
      JOIN pg_class ch ON ch.oid = k.conrelid AND ch.relkind IN ('r','p')
      JOIN pg_class pa ON pa.oid = k.confrelid
      JOIN pg_namespace ns ON ns.oid = ch.relnamespace AND ns.nspname = 'public'
     WHERE k.contype = 'f' AND k.confdeltype = 'c'
       AND pa.relname IN ('sites','projects','users','steering_submissions',
                          'steering_committees','plc22_steering_committees',
                          'register_records','external_parties','warehouse_items',
                          'pmo_portfolios','pmo_programmes','assets','om_tickets')
       AND (ch.relname ~ '(dossier|handover|custody|gate|lifecycle|decision|vote|evidence|audit|dispatch|sla_pause|permit|ticket|batch|submission|approval|signoff|certificate|inspection|acceptance)'
            OR ch.relname IN ('handover_dossiers','handover_batch_items','site_gate_events',
                              'om_site_lifecycle_events','steering_decisions','steering_votes',
                              'steering_evidence','om_sla_pauses','om_dispatches'))
     ORDER BY ch.relname, k.conname
  LOOP
    SELECT string_agg(quote_ident(a.attname), ', ' ORDER BY u.ord),
           (SELECT string_agg(quote_ident(pa2.attname), ', ' ORDER BY u2.ord)
              FROM unnest((SELECT confkey FROM pg_constraint WHERE oid = f.con_oid))
                   WITH ORDINALITY u2(attnum, ord)
              JOIN pg_attribute pa2
                ON pa2.attrelid = (SELECT confrelid FROM pg_constraint WHERE oid = f.con_oid)
               AND pa2.attnum = u2.attnum)
      INTO child_cols, parent_cols
      FROM unnest((SELECT conkey FROM pg_constraint WHERE oid = f.con_oid))
           WITH ORDINALITY u(attnum, ord)
      JOIN pg_attribute a
        ON a.attrelid = (SELECT conrelid FROM pg_constraint WHERE oid = f.con_oid)
       AND a.attnum = u.attnum;
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', f.child, f.conname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%s) '
                   'REFERENCES public.%I (%s) ON DELETE RESTRICT',
                   f.child, f.conname, child_cols, f.parent, parent_cols);
    INSERT INTO public.rel_cascade_conversions (child_table, constraint_name, parent_table)
    VALUES (f.child, f.conname, f.parent)
    ON CONFLICT (child_table, constraint_name) DO NOTHING;
    converted := converted + 1;
  END LOOP;
  RAISE NOTICE 'REL-20 evidence CASCADE -> RESTRICT conversions: %', converted;
END $$;

CREATE OR REPLACE FUNCTION public.rel_cascade_remaining()
RETURNS TABLE (child_table text, constraint_name text, parent_table text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT ch.relname, k.conname, pa.relname
    FROM pg_constraint k
    JOIN pg_class ch ON ch.oid = k.conrelid AND ch.relkind IN ('r','p')
    JOIN pg_class pa ON pa.oid = k.confrelid
    JOIN pg_namespace ns ON ns.oid = ch.relnamespace AND ns.nspname = 'public'
   WHERE k.contype = 'f' AND k.confdeltype = 'c'
     AND pa.relname IN ('sites','projects','users','steering_submissions',
                        'steering_committees','plc22_steering_committees',
                        'register_records','external_parties','warehouse_items',
                        'pmo_portfolios','pmo_programmes','assets','om_tickets')
$$;
REVOKE ALL ON FUNCTION public.rel_cascade_remaining() FROM PUBLIC;

-- Delete impact preview: how many child rows reference one parent row.
CREATE OR REPLACE FUNCTION public.rel_delete_impact(p_table text, p_id uuid)
RETURNS TABLE (child_table text, child_column text, rows_referencing bigint,
               delete_action text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE f record; n bigint;
BEGIN
  FOR f IN
    SELECT ch.relname AS child, a.attname AS col,
           CASE k.confdeltype WHEN 'c' THEN 'cascade' WHEN 'r' THEN 'restrict'
                WHEN 'n' THEN 'set_null' WHEN 'd' THEN 'set_default' ELSE 'no_action' END AS act
      FROM pg_constraint k
      JOIN pg_class ch ON ch.oid = k.conrelid AND ch.relkind IN ('r','p')
      JOIN pg_class pa ON pa.oid = k.confrelid AND pa.relname = p_table
      JOIN pg_namespace ns ON ns.oid = ch.relnamespace AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = ch.oid AND a.attnum = k.conkey[1]
     WHERE k.contype = 'f' AND cardinality(k.conkey) = 1
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I WHERE %I = $1', f.child, f.col)
      INTO n USING p_id;
    IF n > 0 THEN
      child_table := f.child; child_column := f.col;
      rows_referencing := n; delete_action := f.act;
      RETURN NEXT;
    END IF;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.rel_delete_impact(text, uuid) FROM PUBLIC;

-- Void instead of delete for O&M evidence rows (tables land with the O&M
-- carriers; every step is existence-guarded).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_tickets','om_permits','om_dispatches','om_sla_pauses'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I '
                     'ADD COLUMN IF NOT EXISTS voided_at timestamptz, '
                     'ADD COLUMN IF NOT EXISTS voided_by uuid, '
                     'ADD COLUMN IF NOT EXISTS void_reason text', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.rel_no_hard_delete() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF coalesce(current_setting('app.retention_purge', true), '') = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% rows are voided with a reason, not deleted (retention purge only)',
    TG_TABLE_NAME USING ERRCODE = 'restrict_violation';
END $$;
REVOKE ALL ON FUNCTION public.rel_no_hard_delete() FROM PUBLIC;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['om_tickets','om_permits','om_dispatches'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM pg_trigger
                        WHERE tgrelid = to_regclass('public.' || t)
                          AND tgname = 'rel_no_hard_delete_trg') THEN
      EXECUTE format('CREATE TRIGGER rel_no_hard_delete_trg BEFORE DELETE ON public.%I '
                     'FOR EACH ROW EXECUTE FUNCTION public.rel_no_hard_delete()', t);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.om_record_void(p_table text, p_id uuid, p_reason text)
RETURNS jsonb LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE n int;
BEGIN
  IF p_table NOT IN ('om_tickets','om_permits','om_dispatches') THEN
    RAISE EXCEPTION 'void is only for om_tickets, om_permits, om_dispatches'
      USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF p_reason IS NULL OR char_length(btrim(p_reason)) < 3 THEN
    RAISE EXCEPTION 'a void reason is required' USING ERRCODE = 'invalid_parameter_value';
  END IF;
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF to_regclass('public.' || p_table) IS NULL THEN
    RETURN jsonb_build_object('table', p_table, 'id', p_id, 'voided', false, 'present', false);
  END IF;
  EXECUTE format('UPDATE public.%I SET voided_at = now(), voided_by = public.app_actor(), '
                 'void_reason = btrim($2) WHERE id = $1 AND voided_at IS NULL', p_table)
    USING p_id, p_reason;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN jsonb_build_object('table', p_table, 'id', p_id, 'voided', n = 1, 'present', true);
END $$;
REVOKE ALL ON FUNCTION public.om_record_void(text, uuid, text) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.om_record_void(text, uuid, text) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.rel_delete_impact(text, uuid) TO sham_app;
    GRANT EXECUTE ON FUNCTION public.rel_cascade_remaining() TO sham_app;
    GRANT SELECT ON public.rel_cascade_conversions TO sham_app;
  END IF;
END $$;

-- Self-check: no evidence-pattern FK from a core master still cascades.
DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.rel_cascade_remaining() r
   WHERE r.child_table ~ '(dossier|handover|custody|gate|lifecycle|decision|vote|evidence|audit|dispatch|sla_pause|permit|ticket|batch|submission|approval|signoff|certificate|inspection|acceptance)';
  IF n <> 0 THEN RAISE EXCEPTION 'REL-20: % evidence CASCADE FK(s) remain', n; END IF;
END $$;
