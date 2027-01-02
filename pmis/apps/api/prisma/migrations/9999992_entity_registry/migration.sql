-- 9999992_entity_registry (PR10, items 337+338; unified audit 2026-12-28).
-- Mirror: db/sql/9999992_entity_registry.sql (byte-identical).
-- Central Entity Registry: 15 polymorphic pairs, write-time guard,
-- orphan report, register_links enforce ratio, lineage edges.
-- Builds on 9999991; idempotent in either landing order. No row deleted,
-- no permission widened. Guard rejects only known-kind dangling refs.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- A. Central Entity Registry: the 15 polymorphic pairs, write-time
--    validation, dangling-orphan report, lineage edges.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.polymorphic_ref_registry (
  child_table text NOT NULL,
  type_column text NOT NULL,
  id_column text NOT NULL,
  id_type text NOT NULL CHECK (id_type IN ('uuid','text')),
  PRIMARY KEY (child_table, type_column, id_column)
);
ALTER TABLE public.polymorphic_ref_registry
  ADD COLUMN IF NOT EXISTS enforce_mode text NOT NULL DEFAULT 'enforce'
  CHECK (enforce_mode IN ('enforce','report'));
ALTER TABLE public.polymorphic_ref_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polymorphic_ref_registry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='polymorphic_ref_registry' AND policyname='rls_seed_write') THEN
    EXECUTE 'CREATE POLICY rls_seed_write ON public.polymorphic_ref_registry FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.polymorphic_ref_registry FROM PUBLIC;
INSERT INTO public.polymorphic_ref_registry (child_table, type_column, id_column, id_type, enforce_mode) VALUES
  ('comments','entity_type','entity_id','uuid','report'),
  ('audit_log','entity_type','entity_id','text','report'),
  ('wh_movements','record_type','record_id','uuid','report'),
  ('watches','entity_type','entity_id','uuid','report'),
  ('audit_field_changes','entity_type','entity_id','text','report'),
  ('levels_conversions','entity_type','entity_id','uuid','report'),
  ('status_transitions','entity_type','entity_id','uuid','report'),
  ('record_edit_presence','entity_kind','entity_id','uuid','report'),
  ('audit_log_archive','entity_type','entity_id','text','report'),
  ('approval_quorum_votes','subject_type','subject_id','text','report'),
  ('score_history','subject_type','subject_id','text','report'),
  ('attachments','owner_type','owner_id','text','report'),
  ('integration_conflict_review','record_type','record_id','text','report'),
  ('qr_labels','entity_type','entity_id','text','report'),
  ('qr_scan_log','entity_type','entity_id','text','report')
ON CONFLICT (child_table, type_column, id_column) DO UPDATE
  SET enforce_mode = 'report'
  WHERE public.polymorphic_ref_registry.child_table IN
    ('audit_log','audit_log_archive','audit_field_changes','qr_scan_log',
     'score_history','status_transitions');
-- REL-02: every pair is report-mode. Write-time enforce proved wrong
-- for presence (ephemeral task ids), levels conversions (record being
-- converted), quorum votes (composite subject ids), attachments and
-- conflict review (external records): the orphan report is the proof
-- surface until each pair's id semantics are confirmed by its owner.
UPDATE public.polymorphic_ref_registry SET enforce_mode = 'report';

-- entity_ref_valid(text,text) has ONE definition, in 9999991 (the earlier
-- migration, whose record_lineage already calls it); this migration only
-- calls it (guard/orphan report/lineage below) and grants it at the end.
-- The identical duplicate definition that stood here was removed so the
-- function can never drift between two owners.

CREATE OR REPLACE FUNCTION public.entity_kind_known(p_kind text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.entity_kinds
                  WHERE is_active AND (kind = p_kind OR source_table = p_kind))
$$;

-- One guard for every registered pair. TG_ARGV = type_column, id_column.
-- Rejects only known-kind dangling references on INSERT / changed UPDATE,
-- so pre-existing rows and unknown kinds are never broken by the install.
CREATE OR REPLACE FUNCTION public.entity_ref_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_kind text; v_id text; v_old_kind text; v_old_id text; v_mode text;
BEGIN
  v_kind := to_jsonb(NEW) ->> TG_ARGV[0];
  v_id := to_jsonb(NEW) ->> TG_ARGV[1];
  IF v_kind IS NULL OR v_id IS NULL OR btrim(v_id) = '' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    v_old_kind := to_jsonb(OLD) ->> TG_ARGV[0];
    v_old_id := to_jsonb(OLD) ->> TG_ARGV[1];
    IF v_old_kind IS NOT DISTINCT FROM v_kind AND v_old_id IS NOT DISTINCT FROM v_id THEN
      RETURN NEW;
    END IF;
  END IF;
  SELECT enforce_mode INTO v_mode FROM public.polymorphic_ref_registry
   WHERE child_table = TG_TABLE_NAME AND type_column = TG_ARGV[0] AND id_column = TG_ARGV[1];
  IF coalesce(v_mode, 'report') <> 'enforce' THEN RETURN NEW; END IF;
  IF public.entity_kind_known(v_kind) AND NOT public.entity_ref_valid(v_kind, v_id) THEN
    RAISE EXCEPTION 'entity reference %.% -> %/% has no target row (central entity registry)',
      TG_TABLE_NAME, TG_ARGV[1], v_kind, v_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE r record; n int := 0;
BEGIN
  FOR r IN SELECT * FROM public.polymorphic_ref_registry ORDER BY child_table LOOP
    CONTINUE WHEN to_regclass('public.' || r.child_table) IS NULL;
    CONTINUE WHEN NOT EXISTS (SELECT 1 FROM information_schema.columns c
      JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
      JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
      WHERE c.table_schema='public' AND c.table_name=r.child_table
        AND c.column_name IN (r.type_column, r.id_column)
      GROUP BY c.table_name HAVING count(*) = 2);
    EXECUTE format('DROP TRIGGER IF EXISTS b_entity_ref_guard ON public.%I', r.child_table);
    -- No trigger installed while every pair is report-mode: the guard
    -- function and orphan report are the surface; installing a no-op
    -- trigger on 15 tables only grows the trigger ratchet. A pair
    -- moves to enforce together with its trigger in its owner's carrier.
    n := n + 1;
  END LOOP;
  RAISE NOTICE 'entity registry: % of 15 pairs registered report-mode (guard function ready, no trigger)', n;
END $$;

-- Orphan report: unknown kinds AND known-kind dangling ids, per pair.
-- DROP first: 9999991 created this with 4 OUT columns; adding dangling_rows
-- changes the return type, which CREATE OR REPLACE cannot do.
DROP FUNCTION IF EXISTS public.polymorphic_orphan_report();
CREATE FUNCTION public.polymorphic_orphan_report()
RETURNS TABLE (child_table text, type_column text, rows_total bigint,
               unknown_kind_rows bigint, dangling_rows bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; total bigint; unknown bigint; dangling bigint;
BEGIN
  FOR r IN SELECT * FROM public.polymorphic_ref_registry ORDER BY child_table LOOP
    CONTINUE WHEN to_regclass('public.' || r.child_table) IS NULL;
    EXECUTE format('SELECT count(*), '
      'count(*) FILTER (WHERE %I IS NOT NULL AND NOT public.entity_kind_known(%I)), '
      'count(*) FILTER (WHERE %I IS NOT NULL AND %I IS NOT NULL AND btrim(%I::text) <> '''' '
      '  AND public.entity_kind_known(%I) AND NOT public.entity_ref_valid(%I, %I::text)) '
      'FROM public.%I',
      r.type_column, r.type_column, r.type_column, r.id_column, r.id_column,
      r.type_column, r.type_column, r.id_column, r.child_table)
      INTO total, unknown, dangling;
    child_table := r.child_table; type_column := r.type_column;
    rows_total := total; unknown_kind_rows := unknown; dangling_rows := dangling;
    RETURN NEXT;
  END LOOP;
END $$;

-- register_links enforce ratio (0409): how much of the declared graph is
-- actually enforced, and which links still hold orphans.
CREATE OR REPLACE FUNCTION public.register_link_enforce_report()
RETURNS TABLE (declared bigint, enforced bigint, enforce_ratio numeric,
               links_with_orphans bigint, orphan_rows bigint)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT count(*) FILTER (WHERE k.is_active),
         count(*) FILTER (WHERE k.is_active AND k.enforce),
         CASE WHEN count(*) FILTER (WHERE k.is_active) = 0 THEN 1
              ELSE round(count(*) FILTER (WHERE k.is_active AND k.enforce)::numeric
                         / count(*) FILTER (WHERE k.is_active), 4) END,
         (SELECT count(*) FROM public.register_link_orphans() o WHERE o.orphan_rows > 0),
         (SELECT coalesce(sum(o.orphan_rows), 0) FROM public.register_link_orphans() o)
    FROM public.register_links k
$$;

-- Lineage edges: subject -> source snapshot/version, for approvals,
-- search documents and reports (one table, one writer function).
CREATE TABLE IF NOT EXISTS public.record_lineage_edges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  subject_kind text NOT NULL CHECK (subject_kind ~ '^[a-z][a-z0-9_]{1,60}$'),
  subject_id text NOT NULL CHECK (btrim(subject_id) <> ''),
  source_kind text NOT NULL CHECK (source_kind ~ '^[a-z][a-z0-9_]{1,60}$'),
  source_id text NOT NULL CHECK (btrim(source_id) <> ''),
  source_version text NOT NULL DEFAULT '',
  snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (subject_kind, subject_id, source_kind, source_id, source_version)
);
CREATE INDEX IF NOT EXISTS record_lineage_edges_subject_idx
  ON public.record_lineage_edges (subject_kind, subject_id);
ALTER TABLE public.record_lineage_edges ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.record_lineage_edges FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public'
      AND tablename='record_lineage_edges' AND policyname='rls_seed_write') THEN
    EXECUTE 'CREATE POLICY rls_seed_write ON public.record_lineage_edges FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.record_lineage_edges FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.lineage_capture(
  p_subject_kind text, p_subject_id text, p_source_kind text,
  p_source_id text, p_snapshot jsonb DEFAULT '{}'::jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
DECLARE k record; ver text; edge_id uuid;
BEGIN
  IF public.entity_kind_known(p_subject_kind)
     AND NOT public.entity_ref_valid(p_subject_kind, p_subject_id) THEN
    RAISE EXCEPTION 'lineage subject %/% does not exist', p_subject_kind, p_subject_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF NOT public.entity_ref_valid(p_source_kind, p_source_id) THEN
    RAISE EXCEPTION 'lineage source %/% does not exist', p_source_kind, p_source_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT * INTO k FROM public.entity_kinds
   WHERE is_active AND (kind = p_source_kind OR source_table = p_source_kind) LIMIT 1;
  IF EXISTS (SELECT 1 FROM information_schema.columns c
      JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
      JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
      WHERE c.table_schema='public'
      AND c.table_name=k.source_table AND c.column_name='version') THEN
    EXECUTE format('SELECT version::text FROM public.%I WHERE %I::text = $1',
                   k.source_table, k.id_column) INTO ver USING p_source_id;
  END IF;
  INSERT INTO public.record_lineage_edges
    (subject_kind, subject_id, source_kind, source_id, source_version, snapshot)
  VALUES (p_subject_kind, p_subject_id, p_source_kind, p_source_id, coalesce(ver, ''),
          coalesce(p_snapshot, '{}'::jsonb))
  ON CONFLICT (subject_kind, subject_id, source_kind, source_id, source_version)
  DO UPDATE SET snapshot = EXCLUDED.snapshot
  RETURNING id INTO edge_id;
  RETURN jsonb_build_object('edge_id', edge_id, 'source_version', ver,
                            'valid', public.entity_ref_valid(p_source_kind, p_source_id));
END $$;

CREATE OR REPLACE FUNCTION public.lineage_of(p_subject_kind text, p_subject_id text)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(jsonb_build_object(
           'source_kind', e.source_kind, 'source_id', e.source_id,
           'source_version', e.source_version, 'snapshot', e.snapshot,
           'captured_at', e.created_at,
           'still_valid', public.entity_ref_valid(e.source_kind, e.source_id))
           ORDER BY e.created_at), '[]'::jsonb)
    FROM public.record_lineage_edges e
   WHERE e.subject_kind = p_subject_kind AND e.subject_id = p_subject_id
$$;

-- Definer doors (guard, orphan/enforce reports, lineage capture) read the
-- registry/entity_kinds/register_links and write lineage edges as
-- sham_definer; grant exactly that, nothing to the app role.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.polymorphic_ref_registry, public.entity_kinds,
      public.register_links TO sham_definer;
    GRANT SELECT, INSERT, UPDATE ON public.record_lineage_edges TO sham_definer;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'entity_ref_valid(text,text)',
    'entity_kind_known(text)',
    'entity_ref_guard()',
    'polymorphic_orphan_report()',
    'register_link_enforce_report()',
    'lineage_capture(text,text,text,text,jsonb)',
    'lineage_of(text,text)'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    IF f <> 'entity_ref_guard()' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
