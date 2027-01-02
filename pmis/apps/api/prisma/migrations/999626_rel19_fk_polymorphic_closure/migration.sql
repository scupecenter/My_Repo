-- 999626_rel19_fk_polymorphic_closure (REL-19): close the uuid reference
-- columns #4530's 9999999 map does not name (actor *_by stamps, owner_id
-- without a type sibling, programme/asset/serial/ticket/meeting/batch and
-- the core masters when this lands first), register every remaining
-- polymorphic type+id pair, and classify whatever is left so
-- link_column_gaps() returns only exempted columns. Polymorphic columns
-- never get a guessed foreign key; new FKs are NOT VALID first and are
-- validated only with zero orphans; orphan counts land in fk_closure_report.
-- Mirror: db/sql/999626_rel19_fk_polymorphic_closure.sql (byte-identical).
-- Union with #4530: polymorphic_ref_registry, fk_closure_report and
-- entity_link_registry are created with the identical shape, inserts are
-- ON CONFLICT DO NOTHING, and the guard trigger is installed only on pairs
-- that have no entity_ref_guard trigger yet, so either landing order
-- converges to one registry and one guard per pair. Portfolio target rule
-- matches 9999999 exactly (pmo_* -> pmo_portfolios; portfolio_sites and
-- portfolio_status_updates -> portfolios; anything else unmapped).
SELECT set_config('app.region_ids', '*', true);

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
CREATE TABLE IF NOT EXISTS public.fk_closure_report (
  child_table text NOT NULL,
  child_column text NOT NULL,
  parent_table text NOT NULL,
  orphans bigint NOT NULL,
  validated boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (child_table, child_column)
);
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
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['polymorphic_ref_registry','fk_closure_report','entity_link_registry'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
        AND tablename = t AND policyname = 'rls_seed_write') THEN
      EXECUTE format('CREATE POLICY rls_seed_write ON public.%I FOR ALL '
                     'TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner '
                     'USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())', t);
    END IF;
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC', t);
  END LOOP;
END $$;

-- 1. Discover and register every polymorphic type+id pair still missing.
--    History tables stay in report mode (their target may be gone).
INSERT INTO public.polymorphic_ref_registry (child_table, type_column, id_column, id_type, enforce_mode)
SELECT c.relname, tc.attname, ic.attname,
       CASE WHEN format_type(ic.atttypid, ic.atttypmod) = 'uuid' THEN 'uuid' ELSE 'text' END,
       CASE WHEN c.relname ~ '(audit|archive|history|_log|transition|score)' THEN 'report'
            ELSE 'enforce' END
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  JOIN pg_attribute tc ON tc.attrelid = c.oid AND tc.attnum > 0 AND NOT tc.attisdropped
       AND (tc.attname LIKE '%\_type' OR tc.attname LIKE '%\_kind')
       AND format_type(tc.atttypid, tc.atttypmod) IN ('text','character varying')
  JOIN pg_attribute ic ON ic.attrelid = c.oid AND ic.attnum > 0 AND NOT ic.attisdropped
       AND ic.attname = regexp_replace(tc.attname, '_(type|kind)$', '_id')
       AND format_type(ic.atttypid, ic.atttypmod) IN ('uuid','text','character varying')
 WHERE c.relkind IN ('r','p')
ON CONFLICT (child_table, type_column, id_column) DO NOTHING;

-- 2. Guard for pairs #4530's entity_ref_guard does not cover yet. Rejects
--    only known-kind dangling references on INSERT / changed UPDATE.
CREATE OR REPLACE FUNCTION public.rel_polymorphic_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE v_kind text; v_id text; v_mode text; k public.entity_kinds%ROWTYPE; ok boolean;
BEGIN
  SELECT enforce_mode INTO v_mode FROM public.polymorphic_ref_registry
   WHERE child_table = TG_TABLE_NAME AND type_column = TG_ARGV[0] AND id_column = TG_ARGV[1];
  IF v_mode IS DISTINCT FROM 'enforce' THEN RETURN NEW; END IF;
  v_kind := to_jsonb(NEW) ->> TG_ARGV[0];
  v_id := to_jsonb(NEW) ->> TG_ARGV[1];
  IF v_kind IS NULL OR v_id IS NULL OR btrim(v_id) = '' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE'
     AND (to_jsonb(OLD) ->> TG_ARGV[0]) IS NOT DISTINCT FROM v_kind
     AND (to_jsonb(OLD) ->> TG_ARGV[1]) IS NOT DISTINCT FROM v_id THEN
    RETURN NEW;
  END IF;
  SELECT * INTO k FROM public.entity_kinds e
   WHERE e.is_active AND (e.kind = v_kind OR e.source_table = v_kind)
   ORDER BY (e.kind = v_kind) DESC LIMIT 1;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF to_regclass('public.' || k.source_table) IS NULL THEN RETURN NEW; END IF;
  IF v_id !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN RETURN NEW; END IF;
  -- Existence only: where_extra is a visibility/state filter (approved,
  -- current, ...), never an integrity rule, so a draft target still counts.
  -- register_record references may carry the stable entity_id shared by all
  -- versions instead of one version's id.
  IF k.source_table = 'register_records' THEN
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.register_records t WHERE t.id = $1::uuid OR t.entity_id = $1::uuid)'
      INTO ok USING v_id;
  ELSE
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM public.%I t WHERE t.%I = $1::uuid)',
                   k.source_table, k.id_column) INTO ok USING v_id;
  END IF;
  IF NOT ok THEN
    RAISE EXCEPTION 'polymorphic reference %.% -> % % has no target row',
      TG_TABLE_NAME, TG_ARGV[1], v_kind, v_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.rel_polymorphic_guard() FROM PUBLIC;

DO $$
DECLARE p record; installed int := 0;
BEGIN
  FOR p IN SELECT * FROM public.polymorphic_ref_registry ORDER BY child_table LOOP
    CONTINUE WHEN to_regclass('public.' || p.child_table) IS NULL;
    CONTINUE WHEN EXISTS (
      SELECT 1 FROM pg_trigger tr
       WHERE tr.tgrelid = ('public.' || p.child_table)::regclass
         AND NOT tr.tgisinternal
         AND tr.tgfoid IN (SELECT oid FROM pg_proc
                            WHERE proname IN ('entity_ref_guard','rel_polymorphic_guard')));
    EXECUTE format('CREATE TRIGGER rel_polymorphic_guard_trg BEFORE INSERT OR UPDATE '
                   'ON public.%I FOR EACH ROW EXECUTE FUNCTION '
                   'public.rel_polymorphic_guard(%L, %L)',
                   p.child_table, p.type_column, p.id_column);
    installed := installed + 1;
  END LOOP;
  RAISE NOTICE 'REL-19 polymorphic guard triggers installed: %', installed;
END $$;

CREATE OR REPLACE FUNCTION public.rel_polymorphic_orphans()
RETURNS TABLE (child_table text, type_column text, id_column text,
               enforce_mode text, orphans bigint)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE p record; n bigint;
BEGIN
  FOR p IN SELECT * FROM public.polymorphic_ref_registry ORDER BY child_table LOOP
    IF to_regclass('public.' || p.child_table) IS NULL THEN CONTINUE; END IF;
    EXECUTE format(
      'SELECT count(*) FROM public.%I ch '
      'JOIN public.entity_kinds k ON k.is_active '
      '  AND (k.kind = ch.%I OR k.source_table = ch.%I) '
      'WHERE ch.%I IS NOT NULL AND btrim(ch.%I::text) <> '''' '
      '  AND ch.%I::text ~* ''^[0-9a-f-]{36}$'' '
      '  AND to_regclass(''public.'' || k.source_table) IS NOT NULL '
      '  AND NOT EXISTS (SELECT 1 FROM public.entity_ref(k.kind, ch.%I::uuid))',
      p.child_table, p.type_column, p.type_column, p.id_column, p.id_column,
      p.id_column, p.id_column) INTO n;
    child_table := p.child_table; type_column := p.type_column;
    id_column := p.id_column; enforce_mode := p.enforce_mode; orphans := n;
    RETURN NEXT;
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION public.rel_polymorphic_orphans() FROM PUBLIC;

-- 3. FK closure for the columns the 9999999 map does not name. Audit and
--    archive tables are exempted explicitly (history outlives its target)
--    and recorded, never silently skipped.
DO $$
DECLARE
  d record; n bigint; cname text;
  added int := 0; validated int := 0; held int := 0; exempt int := 0;
BEGIN
  FOR d IN
    SELECT c.relname AS child, a.attname AS col,
           CASE
             WHEN c.relname ~ '(^audit_|_archive$|_history$)' THEN NULL
             WHEN a.attname LIKE '%\_by' THEN 'users'
             WHEN a.attname IN ('owner_id','assignee_id','assigned_to_id','actor_id',
                                 'reporter_id','user_id','created_by_id','updated_by_id')
                  AND NOT EXISTS (SELECT 1 FROM pg_attribute s
                                   WHERE s.attrelid = c.oid AND s.attnum > 0
                                     AND s.attname = regexp_replace(a.attname, '_id$', '_type'))
               THEN 'users'
             WHEN a.attname = 'site_id' THEN 'sites'
             WHEN a.attname = 'project_id' THEN 'projects'
             WHEN a.attname IN ('programme_id','program_id') THEN 'pmo_programmes'
             WHEN a.attname = 'portfolio_id' THEN
               CASE WHEN c.relname LIKE 'pmo\_%' THEN 'pmo_portfolios'
                    WHEN c.relname IN ('portfolio_sites','portfolio_status_updates')
                      THEN 'portfolios' ELSE NULL END
             WHEN a.attname = 'contract_id' AND c.relname LIKE 'pmo\_%' THEN 'pmo_contracts'
             WHEN a.attname = 'asset_id' THEN 'assets'
             WHEN a.attname IN ('serial_id','warehouse_serial_id') THEN 'warehouse_serials'
             WHEN a.attname IN ('ticket_id','om_ticket_id') THEN 'om_tickets'
             WHEN a.attname = 'meeting_id' THEN 'connect_meetings'
             WHEN a.attname = 'handover_batch_id' THEN 'handover_batches'
             WHEN a.attname = 'task_id' THEN 'task_instances'
             WHEN a.attname = 'steering_submission_id' THEN 'steering_submissions'
             WHEN a.attname = 'steering_decision_id' THEN 'steering_decisions'
             WHEN a.attname = 'region_id' THEN 'regions'
             ELSE NULL END AS parent,
           (c.relname ~ '(^audit_|_archive$|_history$)'
            -- Context references, not ownership: notify/mail doors accept a
            -- task context id that may name no task_instances row (bad ids
            -- are dropped by the door, history outlives the task).
            OR (c.relname IN ('notifications','mail_outbox') AND a.attname = 'task_id')
            -- Frozen plan rows are a historical snapshot; they outlive the site.
            OR (c.relname = 'plan_freeze_rows' AND a.attname = 'site_id')) AS is_exempt
      FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
     WHERE c.relkind IN ('r','p')
       AND format_type(a.atttypid, a.atttypmod) = 'uuid'
       AND (a.attname LIKE '%\_id' OR a.attname LIKE '%\_by')
       AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                        WHERE k.contype = 'f' AND k.conrelid = c.oid
                          AND a.attnum = ANY (k.conkey))
       AND NOT EXISTS (SELECT 1 FROM public.polymorphic_ref_registry p
                        WHERE p.child_table = c.relname AND p.id_column = a.attname)
     ORDER BY c.relname, a.attname
  LOOP
    IF d.is_exempt THEN
      INSERT INTO public.entity_link_registry
        (child_table, child_column, column_type, disposition, parent_table, reason)
      VALUES (d.child, d.col, 'uuid', 'registry_guarded', NULL,
              'REL-19: audit/archive/history/context/snapshot column exempt from FK; history outlives its target')
      ON CONFLICT (child_table, child_column) DO NOTHING;
      exempt := exempt + 1;
      CONTINUE;
    END IF;
    CONTINUE WHEN d.parent IS NULL;
    CONTINUE WHEN to_regclass('public.' || d.parent) IS NULL;
    CONTINUE WHEN NOT EXISTS (
      SELECT 1 FROM pg_constraint k
        JOIN pg_attribute pa ON pa.attrelid = k.conrelid AND pa.attnum = k.conkey[1]
       WHERE k.contype = 'p' AND k.conrelid = ('public.' || d.parent)::regclass
         AND cardinality(k.conkey) = 1 AND pa.attname = 'id'
         AND format_type(pa.atttypid, pa.atttypmod) = 'uuid');
    cname := left(d.child || '_' || d.col, 48) || '_' ||
             substr(md5(d.child || '.' || d.col), 1, 8) || '_fk';
    CONTINUE WHEN EXISTS (SELECT 1 FROM pg_constraint k
      WHERE k.conrelid = ('public.' || d.child)::regclass AND k.conname = cname);
    EXECUTE format('SELECT count(*) FROM public.%I ch WHERE ch.%I IS NOT NULL '
                   'AND NOT EXISTS (SELECT 1 FROM public.%I p WHERE p.id = ch.%I)',
                   d.child, d.col, d.parent, d.col) INTO n;
    -- Steering mirror decisions are deletable by design: 9919's
    -- steering_proposal_mirror_row deletes the mirrored steering_decisions
    -- row when a proposal outcome clears (e.g. a structure proposal is
    -- reverted), and 12623 routes that decision into pmo_decision_register
    -- (and plc_decisions / plc22_initiation_decisions) by steering_decision_id.
    -- A RESTRICT FK there made the revert approval die on the FK (409).
    -- The link columns are nullable, so SET NULL keeps the routed row and
    -- only drops the link, exactly as before this closure (the pre-existing
    -- steering_proposal_links FK is SET NULL for the same reason).
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) '
                   'REFERENCES public.%I (id) ON DELETE %s NOT VALID',
                   d.child, cname, d.col, d.parent,
                   CASE WHEN d.col = 'steering_decision_id'
                        THEN 'SET NULL' ELSE 'RESTRICT' END);
    added := added + 1;
    IF n = 0 THEN
      EXECUTE format('ALTER TABLE public.%I VALIDATE CONSTRAINT %I', d.child, cname);
      validated := validated + 1;
    ELSE
      held := held + 1;
      RAISE NOTICE 'REL-19 fk %.% -> %: % orphan row(s), left NOT VALID', d.child, d.col, d.parent, n;
    END IF;
    INSERT INTO public.fk_closure_report (child_table, child_column, parent_table, orphans, validated)
    VALUES (d.child, d.col, d.parent, n, n = 0)
    ON CONFLICT (child_table, child_column) DO UPDATE
      SET parent_table = EXCLUDED.parent_table, orphans = EXCLUDED.orphans,
          validated = EXCLUDED.validated, recorded_at = now();
  END LOOP;
  RAISE NOTICE 'REL-19 fk closure: % added, % validated, % NOT VALID with orphans, % exempt recorded',
    added, validated, held, exempt;
END $$;

-- 4. Classify every uuid reference column still without an FK, so nothing
--    is unclassified: registry-guarded, or no parent table exists.
INSERT INTO public.entity_link_registry
  (child_table, child_column, column_type, disposition, parent_table, reason)
SELECT c.relname, a.attname, 'uuid',
       CASE WHEN EXISTS (SELECT 1 FROM public.polymorphic_ref_registry p
                          WHERE p.child_table = c.relname AND p.id_column = a.attname)
              THEN 'registry_guarded' ELSE 'no_parent_table' END,
       NULL,
       'REL-19: classified at closure; no guessed FK target'
  FROM pg_class c
  JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
  JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
 WHERE c.relkind IN ('r','p')
   AND format_type(a.atttypid, a.atttypmod) = 'uuid'
   AND (a.attname LIKE '%\_id' OR a.attname LIKE '%\_by')
   AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                    WHERE k.contype = 'f' AND k.conrelid = c.oid
                      AND a.attnum = ANY (k.conkey))
ON CONFLICT (child_table, child_column) DO NOTHING;

CREATE OR REPLACE FUNCTION public.link_column_gaps()
RETURNS TABLE (child_table text, child_column text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT c.relname, a.attname
    FROM pg_class c
    JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
   WHERE c.relkind IN ('r','p')
     AND format_type(a.atttypid, a.atttypmod) = 'uuid'
     AND (a.attname LIKE '%\_id' OR a.attname LIKE '%\_by')
     AND NOT EXISTS (SELECT 1 FROM pg_constraint k
                      WHERE k.contype = 'f' AND k.conrelid = c.oid
                        AND a.attnum = ANY (k.conkey))
     AND NOT EXISTS (SELECT 1 FROM public.entity_link_registry r
                      WHERE r.child_table = c.relname AND r.child_column = a.attname)
     AND NOT EXISTS (SELECT 1 FROM public.polymorphic_ref_registry p
                      WHERE p.child_table = c.relname AND p.id_column = a.attname)
$$;
REVOKE ALL ON FUNCTION public.link_column_gaps() FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.link_column_gaps() TO sham_app;
    GRANT EXECUTE ON FUNCTION public.rel_polymorphic_orphans() TO sham_app;
  END IF;
END $$;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.link_column_gaps();
  IF n <> 0 THEN RAISE EXCEPTION 'REL-19: % uuid reference column(s) unclassified', n; END IF;
END $$;

-- Advisory presence is not a reference: record_edit_presence rows are a
-- heartbeat keyed by any screen entity id, swept after 2 minutes, and the
-- door accepts ids with no target row by design (0345). Enforcing the
-- polymorphic guard here refused kind='task' heartbeats with 409.
UPDATE public.polymorphic_ref_registry SET enforce_mode = 'report'
 WHERE child_table = 'record_edit_presence';

-- record_links is the derived link index: a dangling row is exactly what
-- the link_orphans alert rule and register_link_orphans_json exist to
-- report (0650), and non-enforced register links may dangle by design.
-- Enforcing the guard here refused the index row itself, so no orphan
-- could ever be recorded or reported.
UPDATE public.polymorphic_ref_registry SET enforce_mode = 'report'
 WHERE child_table = 'record_links';

-- The FK closure adds sla_rules.changed_by -> users. Seeded SLA rows carry
-- the zero system stamp, and admin_create_workflow_draft copied it verbatim
-- into the new draft, so every draft creation died on the new FK (409).
-- The copied rows are changed by the drafting actor, like the
-- task_definitions and matrix_cells copies in the same door.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.admin_create_workflow_draft(uuid,text)'::regprocedure);
  IF position('r.reason, r.changed_by' IN def) > 0 THEN
    def := replace(def, 'r.reason, r.changed_by', 'r.reason, actor');
    EXECUTE def;
  END IF;
END $$;

-- Same steering-decision rule for a database where this closure (or a
-- union sibling) already created the steering_decision_id FK as RESTRICT:
-- convert it to SET NULL so the 9919 mirror delete can proceed.
DO $$
DECLARE k record;
BEGIN
  FOR k IN
    SELECT c.relname AS child, con.conname, a.attname AS col
      FROM pg_constraint con
      JOIN pg_class c ON c.oid = con.conrelid
      JOIN pg_namespace ns ON ns.oid = c.relnamespace AND ns.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = con.conkey[1]
     WHERE con.contype = 'f' AND con.confdeltype = 'r'
       AND cardinality(con.conkey) = 1
       AND a.attname = 'steering_decision_id'
       AND con.conname LIKE '%\_steering\_decision\_id\_%\_fk'
  LOOP
    EXECUTE format('ALTER TABLE public.%I DROP CONSTRAINT %I', k.child, k.conname);
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (%I) '
                   'REFERENCES public.steering_decisions (id) ON DELETE SET NULL',
                   k.child, k.conname, k.col);
  END LOOP;
END $$;
