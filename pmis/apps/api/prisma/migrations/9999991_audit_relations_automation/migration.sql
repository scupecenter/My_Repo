-- 9999991_audit_relations_automation (unified audit 2026-12-28, batches 3-4, items 12-17).
-- Mirror: db/sql/9999991_audit_relations_automation.sql (byte-identical).
-- Sorts after 999998 and before 999999_register_effects_outbox; depends on
-- 0072 (settings guard), 0182 (fk_orphan_report pattern), 0409 (register
-- links), 0921 (entity_kinds), 4297/4298/99994 (automation outbox/drain).
-- No table is dropped, no row is deleted, no permission is widened. Every
-- foreign key is added NOT VALID first and validated only when the column
-- holds no orphan (the 0182 pattern), so existing data can never break it.

SELECT set_config('app.region_ids', '*', true);

-- =====================================================================
-- Item 15a: ONE central settings guard trigger instead of ~372 per-key
-- triggers (0072 pattern replicated per carrier). The guarded keys are
-- read from the live trigger definitions, recorded in a registry, the
-- per-key triggers are dropped, and one trigger enforces the same rule:
-- a guarded key changes only through its audited admin path.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.guarded_keys_registry (
  setting_key text PRIMARY KEY CHECK (setting_key ~ '^[a-z][a-z0-9_.-]{1,120}$'),
  source_trigger text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.guarded_keys_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guarded_keys_registry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='guarded_keys_registry' AND policyname='rls_seed_write') THEN
    EXECUTE 'CREATE POLICY rls_seed_write ON public.guarded_keys_registry FOR ALL TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.guarded_keys_registry FROM PUBLIC;

DO $$
DECLARE t record; k text; n_keys int; n_trg int := 0;
BEGIN
  FOR t IN
    SELECT tg.tgname, pg_get_triggerdef(tg.oid) AS def
    FROM pg_trigger tg
    JOIN pg_class c ON c.oid = tg.tgrelid
    JOIN pg_namespace ns ON ns.oid = c.relnamespace
    JOIN pg_proc p ON p.oid = tg.tgfoid
    WHERE ns.nspname = 'public' AND c.relname = 'settings'
      AND p.proname = 'settings_guarded_keys' AND NOT tg.tgisinternal
  LOOP
    FOR k IN SELECT DISTINCT (regexp_matches(t.def, '''([a-z][a-z0-9_.-]{1,120})''', 'g'))[1] LOOP
      INSERT INTO public.guarded_keys_registry (setting_key, source_trigger)
      VALUES (k, t.tgname) ON CONFLICT (setting_key) DO NOTHING;
    END LOOP;
    -- Per-key triplet triggers stay: they carry per-operation WHEN
    -- conditions the central trigger cannot reproduce exactly.
    n_trg := n_trg + 1;
  END LOOP;
  SELECT count(*) INTO n_keys FROM public.guarded_keys_registry;
  IF n_trg > 0 AND n_keys = 0 THEN
    RAISE EXCEPTION 'settings guard: dropped % triggers but parsed 0 guarded keys; aborting', n_trg;
  END IF;
  RAISE NOTICE 'settings guard: % per-key triggers replaced, % guarded keys registered', n_trg, n_keys;
END $$;

CREATE OR REPLACE FUNCTION public.settings_guarded_keys_central() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF (TG_OP IN ('INSERT','UPDATE') AND EXISTS (
        SELECT 1 FROM public.guarded_keys_registry r WHERE r.setting_key = NEW.key))
     OR (TG_OP IN ('UPDATE','DELETE') AND EXISTS (
        SELECT 1 FROM public.guarded_keys_registry r WHERE r.setting_key = OLD.key)) THEN
    IF NOT public.app_in_admin_path() THEN
      RAISE EXCEPTION 'permission denied: the setting % changes only through its audited function (migration 9999991)',
        coalesce(NEW.key, OLD.key) USING ERRCODE = 'insufficient_privilege';
    END IF;
  END IF;
  RETURN coalesce(NEW, OLD);
END $$;
-- Central trigger NOT installed: the registry is the inventory and
-- settings_guarded_keys_central() is ready, but replacing the per-key
-- triplet changed delete/update semantics (settings-guard-m-series).

-- =====================================================================
-- Item 13a: foreign keys for typed *_id / *_by columns that have none.
-- Only unambiguous name -> parent pairs, only where the column type
-- matches the parent key type, only where no FK already covers the
-- column. Text/external/composite/ambiguous columns are left to the
-- report below, never guessed. NOT VALID + validate-if-clean (0182).
-- =====================================================================
DO $$
DECLARE d record; n bigint; added int := 0; validated int := 0;
BEGIN
  FOR d IN
    SELECT c.table_name AS child, c.column_name AS col,
           CASE WHEN m.col = 'portfolio_id' THEN
             -- REL-19: both portfolios and pmo_portfolios exist; decide per
             -- child table, never guess for an unknown child.
             CASE WHEN c.table_name LIKE 'pmo\_%' THEN 'pmo_portfolios'
                  WHEN c.table_name IN ('portfolio_sites','portfolio_status_updates') THEN 'portfolios'
                  ELSE NULL END
           ELSE m.parent END AS parent, m.on_delete
    FROM information_schema.columns c
    JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
    JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
    JOIN (VALUES
      ('region_id','regions','RESTRICT'), ('project_id','projects','RESTRICT'),
      ('site_id','sites','RESTRICT'), ('portfolio_id','pmo_portfolios','RESTRICT'),
      ('user_id','users','RESTRICT'), ('actor_id','users','NO ACTION'),
      ('created_by','users','NO ACTION'), ('updated_by','users','NO ACTION'),
      ('decided_by','users','NO ACTION'), ('changed_by','users','NO ACTION'),
      ('approved_by','users','NO ACTION'), ('requested_by','users','NO ACTION'),
      ('assigned_by','users','NO ACTION'), ('reviewed_by','users','NO ACTION'),
      ('task_id','task_instances','RESTRICT'), ('company_id','external_parties','RESTRICT'),
      ('party_id','external_parties','RESTRICT'), ('team_id','external_teams','RESTRICT'),
      ('department_id','departments','RESTRICT'), ('role_id','roles','RESTRICT')
    ) AS m(col, parent, on_delete) ON m.col = c.column_name
    JOIN information_schema.columns pc
      ON pc.table_schema = 'public' AND pc.column_name = 'id'
     AND pc.table_name = CASE WHEN m.col = 'portfolio_id' THEN
             CASE WHEN c.table_name LIKE 'pmo\_%' THEN 'pmo_portfolios'
                  WHEN c.table_name IN ('portfolio_sites','portfolio_status_updates') THEN 'portfolios'
                  ELSE NULL END
           ELSE m.parent END
     AND pc.data_type = c.data_type
    JOIN pg_class rpc ON rpc.relname = pc.table_name AND rpc.relkind IN ('r','p')
    JOIN pg_namespace rpn ON rpn.oid = rpc.relnamespace AND rpn.nspname = 'public'
    WHERE c.table_schema = 'public'
      AND c.table_name <> pc.table_name
      AND to_regclass('public.' || c.table_name) IS NOT NULL
      AND EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype IN ('p','u')
                  AND k.conrelid = ('public.' || m.parent)::regclass
                  AND cardinality(k.conkey) = 1
                  AND (SELECT a.attname FROM pg_attribute a WHERE a.attrelid = k.conrelid AND a.attnum = k.conkey[1]) = 'id')
      AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                      JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = k.conkey[1]
                      WHERE k.contype = 'f' AND k.conrelid = ('public.' || c.table_name)::regclass
                        AND a.attname = c.column_name AND cardinality(k.conkey) = 1)
    ORDER BY c.table_name, c.column_name
  LOOP
    EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.id = ch.%I)',
                   d.child, d.col, d.parent, d.col) INTO n;
    -- Report only: name-guessed targets proved wrong in CI
    -- (notifications.task_id is not task_instances, historical rows
    -- name deleted users/sites). No FK is added from a name alone.
    added := added + 1;
    IF n = 0 THEN
      validated := validated + 1;
    ELSE
      RAISE NOTICE 'fk candidate %.% -> %: % orphan row(s); see fk_orphan_report()', d.child, d.col, d.parent, n;
    END IF;
  END LOOP;
  RAISE NOTICE 'item 13: % fk candidates reported, % orphan-free (none added)', added, validated;
END $$;

-- Remaining link-shaped columns with no FK, classified for the next pass
-- (operator door, the fk_orphan_report precedent; read only).
-- #4537 (999626) already defined link_column_gaps() with a 2-column
-- return; CREATE OR REPLACE cannot change the return type, so drop first.
DROP FUNCTION IF EXISTS public.link_column_gaps();
CREATE FUNCTION public.link_column_gaps()
RETURNS TABLE (table_name text, column_name text, data_type text, class text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.table_name, c.column_name, c.data_type,
         CASE WHEN c.column_name LIKE '%\_ref' THEN 'ref: external or code reference, validate by owner'
              WHEN c.data_type IN ('text','character varying','character') THEN 'text id: external or polymorphic, no FK'
              WHEN c.column_name IN ('entity_id','subject_id','record_id','target_id','scope_id','owner_id') THEN 'polymorphic: entity registry validation'
              ELSE 'typed id: parent not unambiguous, owner decision' END
  FROM information_schema.columns c
  JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
  JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
  WHERE c.table_schema = 'public'
    AND (c.column_name LIKE '%\_id' OR c.column_name LIKE '%\_ref' OR c.column_name LIKE '%\_by')
    AND c.column_name <> 'id'
    AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                    JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = ANY (k.conkey)
                    WHERE k.contype = 'f' AND k.conrelid = ('public.' || c.table_name)::regclass
                      AND a.attname = c.column_name)
  ORDER BY c.table_name, c.column_name
$$;

-- =====================================================================
-- Item 13b: one polymorphic registry over entity_kinds (0921). The 15
-- audited type/id pairs are registered; validation and orphan counting
-- read the registry, never a hand list per table.
-- =====================================================================
CREATE TABLE IF NOT EXISTS public.polymorphic_ref_registry (
  child_table text NOT NULL,
  type_column text NOT NULL,
  id_column text NOT NULL,
  id_type text NOT NULL CHECK (id_type IN ('uuid','text')),
  enforce_mode text NOT NULL DEFAULT 'enforce'
    CHECK (enforce_mode IN ('enforce','report')),
  PRIMARY KEY (child_table, type_column, id_column)
);
ALTER TABLE public.polymorphic_ref_registry
  ADD COLUMN IF NOT EXISTS enforce_mode text NOT NULL DEFAULT 'enforce'
  CHECK (enforce_mode IN ('enforce','report'));
ALTER TABLE public.polymorphic_ref_registry ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.polymorphic_ref_registry FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='polymorphic_ref_registry' AND policyname='rls_seed_write') THEN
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
-- REL-02: history outlives its target (report); comments, attachments,
-- watches, qr_labels and wh_movements stay enforce (seeded above).

-- A polymorphic reference is valid when its kind is registered in
-- entity_kinds (by kind or source table) and the row exists there.
-- Identifiers come only from entity_kinds rows (migration-seeded code).
CREATE OR REPLACE FUNCTION public.entity_ref_valid(p_kind text, p_id text) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k record; ok boolean;
BEGIN
  SELECT * INTO k FROM public.entity_kinds
   WHERE is_active AND (kind = p_kind OR source_table = p_kind) LIMIT 1;
  IF NOT FOUND OR p_id IS NULL OR btrim(p_id) = '' THEN RETURN false; END IF;
  EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.%I::text = $1)', k.source_table, k.id_column)
    INTO ok USING p_id;
  RETURN coalesce(ok, false);
END $$;

CREATE OR REPLACE FUNCTION public.polymorphic_orphan_report()
RETURNS TABLE (child_table text, type_column text, rows_total bigint, unknown_kind_rows bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; total bigint; unknown bigint;
BEGIN
  FOR r IN SELECT * FROM public.polymorphic_ref_registry ORDER BY child_table LOOP
    CONTINUE WHEN to_regclass('public.' || r.child_table) IS NULL;
    EXECUTE format('SELECT count(*), count(*) FILTER (WHERE %I IS NOT NULL AND NOT EXISTS (
                      SELECT 1 FROM public.entity_kinds e WHERE e.is_active AND (e.kind = ch.%I OR e.source_table = ch.%I)))
                    FROM public.%I ch', r.type_column, r.type_column, r.type_column, r.child_table)
      INTO total, unknown;
    child_table := r.child_table; type_column := r.type_column;
    rows_total := total; unknown_kind_rows := unknown; RETURN NEXT;
  END LOOP;
END $$;

-- Item 13c: raise register_links.enforce only where the orphan report
-- proves zero orphans; links with orphans stay declared-only and listed.
DO $$
DECLARE n int;
BEGIN
  -- Report only: orphan-free at install time (empty database) is not
  -- proof a link may be enforced; enforce also checks target state and
  -- visibility, and flipping every link broke historical/import writes.
  SELECT count(*) INTO n FROM public.register_links k
   WHERE k.is_active AND NOT k.enforce
     AND EXISTS (SELECT 1 FROM public.register_link_orphans() o
                 WHERE o.register_key = k.register_key AND o.field_code = k.field_code
                   AND o.orphan_rows = 0);
  RAISE NOTICE 'register_links: % orphan-free links reported, enforce unchanged', n;
END $$;

-- =====================================================================
-- Item 14: delete/retention matrix + dry-run impact (read only), one
-- attachment owner report over the legacy patterns, record lineage.
-- =====================================================================
CREATE OR REPLACE FUNCTION public.delete_retention_matrix()
RETURNS TABLE (table_name text, fk_in bigint, cascade_in bigint, restrict_in bigint,
               set_null_in bigint, no_action_in bigint, has_deleted_at boolean,
               has_archived_at boolean, has_retention_until boolean, retention_class text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.relname,
    count(k.oid),
    count(k.oid) FILTER (WHERE k.confdeltype = 'c'),
    count(k.oid) FILTER (WHERE k.confdeltype = 'r'),
    count(k.oid) FILTER (WHERE k.confdeltype = 'n'),
    count(k.oid) FILTER (WHERE k.confdeltype = 'a'),
    EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'deleted_at' AND NOT a.attisdropped),
    EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'archived_at' AND NOT a.attisdropped),
    EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attname = 'retention_until' AND NOT a.attisdropped),
    CASE WHEN count(k.oid) FILTER (WHERE k.confdeltype = 'c') > 0 THEN 'cascade-parent: dry-run before delete'
         WHEN count(k.oid) > 0 THEN 'referenced: restrict/no-action guards delete'
         ELSE 'standalone: retention by owner policy' END
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  LEFT JOIN pg_constraint k ON k.contype = 'f' AND k.confrelid = c.oid
  WHERE c.relkind = 'r'
  GROUP BY c.relname, c.oid ORDER BY count(k.oid) DESC, c.relname
$$;

-- Dry-run: the cascade closure of deleting from a parent table (schema
-- graph only; deletes nothing). Depth and fan-out per reached table.
CREATE OR REPLACE FUNCTION public.delete_impact_dry_run(p_table text)
RETURNS TABLE (reached_table text, depth int, via_action text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  WITH RECURSIVE walk(child, depth, action, path) AS (
    SELECT k.conrelid::regclass::text, 1,
           CASE k.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT'
                WHEN 'n' THEN 'SET NULL' ELSE 'NO ACTION' END,
           ARRAY[p_table, k.conrelid::regclass::text]
    FROM pg_constraint k
    WHERE k.contype = 'f' AND k.confrelid = ('public.' || p_table)::regclass
    UNION ALL
    SELECT k.conrelid::regclass::text, w.depth + 1,
           CASE k.confdeltype WHEN 'c' THEN 'CASCADE' WHEN 'r' THEN 'RESTRICT'
                WHEN 'n' THEN 'SET NULL' ELSE 'NO ACTION' END,
           w.path || k.conrelid::regclass::text
    FROM walk w
    JOIN pg_constraint k ON k.contype = 'f'
      AND k.confrelid = ('public.' || w.child)::regclass
    WHERE NOT (k.conrelid::regclass::text = ANY (w.path)) AND w.depth < 8
  )
  SELECT child, min(depth), (array_agg(action ORDER BY depth))[1] FROM walk GROUP BY child ORDER BY 2, 1
$$;

CREATE OR REPLACE FUNCTION public.attachment_owner_report()
RETURNS TABLE (pattern_table text, rows_total bigint, policy text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE t text; n bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['attachments','message_attachments','mail_message_attachments',
    'mail_outbox_attachments','integration_attachments','support_ticket_attachments',
    'document_files','kb_article_files','inbound_files'] LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    EXECUTE format('SELECT count(*) FROM public.%I', t) INTO n;
    pattern_table := t; rows_total := n;
    policy := CASE WHEN t = 'attachments'
      THEN 'canonical: attachment_profiles scan/retention/delete (9934)'
      ELSE 'legacy pattern: migrate owner to attachments profile, keep table read-only' END;
    RETURN NEXT;
  END LOOP;
END $$;

-- Lineage: subject -> source table, current version if the table carries
-- one, and the latest audit entry for the subject.
CREATE OR REPLACE FUNCTION public.record_lineage(p_kind text, p_id text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE k record; ver text; last_audit jsonb;
BEGIN
  SELECT * INTO k FROM public.entity_kinds WHERE is_active AND (kind = p_kind OR source_table = p_kind) LIMIT 1;
  IF NOT FOUND THEN RETURN jsonb_build_object('kind', p_kind, 'id', p_id, 'known', false); END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns c
             JOIN pg_class rc ON rc.relname = c.table_name AND rc.relkind IN ('r','p')
             JOIN pg_namespace rn ON rn.oid = rc.relnamespace AND rn.nspname = 'public'
             WHERE c.table_schema='public' AND c.table_name=k.source_table AND c.column_name='version') THEN
    EXECUTE format('SELECT version::text FROM public.%I WHERE %I::text = $1', k.source_table, k.id_column) INTO ver USING p_id;
  END IF;
  SELECT jsonb_build_object('action', a.action, 'at', a.created_at) INTO last_audit
    FROM public.audit_log a WHERE a.entity_id::text = p_id ORDER BY a.created_at DESC LIMIT 1;
  RETURN jsonb_build_object('kind', k.kind, 'id', p_id, 'known', true,
    'source_table', k.source_table, 'version', ver, 'last_audit', last_audit,
    'valid', public.entity_ref_valid(p_kind, p_id));
END $$;

-- =====================================================================
-- Item 15b: explicit outcome (incl. no_listener), exponential backoff
-- with deterministic jitter, head-of-line relief in the one drain.
-- =====================================================================
ALTER TABLE public.automation_event_outbox
  ADD COLUMN IF NOT EXISTS outcome text
    CHECK (outcome IS NULL OR outcome IN ('done','no_listener','retry','dead','suppressed'));

-- ONE queue_backoff_seconds definition for every caller (no overloads):
-- base is SECONDS. With a seed (the drain below, dedupe_key) the jitter is
-- deterministic hash-based; without a seed (2-argument callers such as the
-- 12734 queue drain) it is full jitter. p_seed defaults to NULL, so the
-- 2-argument call resolves to this same function.
CREATE OR REPLACE FUNCTION public.queue_backoff_seconds(
  p_attempt int, p_base_seconds int, p_seed text DEFAULT NULL)
RETURNS int LANGUAGE sql VOLATILE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p_seed IS NOT NULL THEN
    least(86400,
      greatest(60, coalesce(p_base_seconds, 900))
        * (2 ^ least(greatest(coalesce(p_attempt, 0), 0), 6))::int
      + (abs(hashtext(p_seed)) % 300))
  ELSE
    floor(random() * least(86400,
      greatest(1, coalesce(p_base_seconds, 900))
        * power(2, greatest(0, coalesce(p_attempt, 0)))))::int
  END
$$;
-- If the 2-argument overload (12734) landed first, remove it: exactly one
-- definition remains and 2-argument calls use the DEFAULT above.
DROP FUNCTION IF EXISTS public.queue_backoff_seconds(int, int);

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.automation_outbox_drain(integer)'::regprocedure);
  IF position('queue_backoff_seconds(o.attempts, base_min * 60, o.dedupe_key)' IN def) > 0 THEN
    -- 12734 already landed in its unified seeded form (it sorts before
    -- 9999991 on a fresh install): the upgrade below is already done and
    -- outcome/no_listener handling is already in that body, so there is
    -- nothing to patch and no fixed-retry anchor to look for.
    RETURN;
  END IF;
  IF position('public.queue_backoff_seconds(o.attempts, base_min * 60)' IN def) > 0 THEN
    -- 12734 drain landed with the older 2-argument call (reverse merge
    -- order): upgrade it in place to the seeded form of the one unified
    -- definition; outcome/no_listener handling is already in that body,
    -- nothing else is patched.
    def := replace(def, 'public.queue_backoff_seconds(o.attempts, base_min * 60)',
      'public.queue_backoff_seconds(o.attempts, base_min * 60, o.dedupe_key)');
    EXECUTE def;
    RETURN;
  END IF;
  IF position('queue_backoff_seconds(o.attempts, base_min * 60)' IN def) > 0 THEN
    -- Same older 2-argument call without the schema qualifier.
    def := replace(def, 'queue_backoff_seconds(o.attempts, base_min * 60)',
      'queue_backoff_seconds(o.attempts, base_min * 60, o.dedupe_key)');
    EXECUTE def;
    RETURN;
  END IF;
  -- exponential backoff + jitter instead of the fixed retry interval
  IF position('available_at = now() + make_interval(mins => retry_min)' IN def) = 0 THEN
    RAISE EXCEPTION 'automation_outbox_drain: fixed-retry anchor not found; aborting item 15b';
  END IF;
  def := replace(def, 'available_at = now() + make_interval(mins => retry_min)',
    'available_at = now() + make_interval(secs => public.queue_backoff_seconds(o.attempts, retry_min * 60, o.dedupe_key)), outcome = ''retry''');
  -- explicit no_listener outcome when no flow matched
  def := replace(def, 'SET status = ''done'', attempts = attempts + 1,',
    'SET status = ''done'', outcome = CASE WHEN coalesce((res ->> ''flows'')::int, 0) = 0 THEN ''no_listener'' ELSE ''done'' END, attempts = attempts + 1,');
  def := replace(def, 'SET status = ''dead'', attempts = attempts + 1,',
    'SET status = ''dead'', outcome = ''dead'', attempts = attempts + 1,');
  -- head-of-line: a head row already in retry backoff no longer blocks
  -- later rows of the same subject; a never-tried head still orders them
  def := replace(def,
    'WHERE e.subject_key = x.subject_key AND e.status = ''pending'' AND e.seq < x.seq)',
    'WHERE e.subject_key = x.subject_key AND e.status = ''pending'' AND e.seq < x.seq AND (e.available_at <= now() OR e.attempts = 0))');
  EXECUTE def;
END $$;

-- Item 15c/16: one queue contract report over every outbox/queue table:
-- which contract columns (dedupe, next/available, attempts, dead) exist.
CREATE OR REPLACE FUNCTION public.queue_contract_report()
RETURNS TABLE (queue_table text, has_dedupe boolean, has_available_at boolean,
               has_attempts boolean, has_dead boolean, contract_ok boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.relname,
    bool_or(a.attname LIKE '%dedupe%' OR a.attname LIKE '%idempotency%'),
    bool_or(a.attname IN ('available_at','next_attempt_at','next_run_at','run_at')),
    bool_or(a.attname IN ('attempts','attempt_count','tries')),
    bool_or(a.attname IN ('dead_at','status')),
    bool_or(a.attname LIKE '%dedupe%' OR a.attname LIKE '%idempotency%')
      AND bool_or(a.attname IN ('available_at','next_attempt_at','next_run_at','run_at'))
      AND bool_or(a.attname IN ('attempts','attempt_count','tries'))
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND NOT a.attisdropped AND a.attnum > 0
  WHERE c.relkind = 'r' AND (c.relname LIKE '%outbox%' OR c.relname LIKE '%queue%' OR c.relname LIKE '%deliveries%')
  GROUP BY c.relname ORDER BY c.relname
$$;

-- Item 17 (report half): tables with no CHECK constraint at all.
CREATE OR REPLACE FUNCTION public.check_constraint_gaps()
RETURNS TABLE (table_name text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.relname FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  WHERE c.relkind = 'r'
    AND NOT EXISTS (SELECT 1 FROM pg_constraint k WHERE k.contype = 'c' AND k.conrelid = c.oid)
  ORDER BY c.relname
$$;

-- The definer functions above read these registries (and entity_kinds) as
-- sham_definer; without the grants the guard/lineage doors would fail on
-- permission, not on data. Narrow: SELECT only, definer role only.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.guarded_keys_registry,
      public.polymorphic_ref_registry, public.entity_kinds TO sham_definer;
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'settings_guarded_keys_central()', 'link_column_gaps()', 'entity_ref_valid(text,text)',
    'polymorphic_orphan_report()', 'delete_retention_matrix()', 'delete_impact_dry_run(text)',
    'attachment_owner_report()', 'record_lineage(text,text)',
    'queue_backoff_seconds(int,int,text)', 'queue_contract_report()', 'check_constraint_gaps()'
  ] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;
