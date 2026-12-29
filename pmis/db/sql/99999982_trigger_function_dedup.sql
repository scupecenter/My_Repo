-- 99999982_trigger_function_dedup (PR6 #4526, items 332+340 closure pass).
-- Mirror: db/sql/99999982_trigger_function_dedup.sql (byte-identical).
-- Renumbered 9999998 -> 9999990 on 2026-12-28: 9999998 is owned by
-- workspace_external_name in #4525 (one number, one owner); 9999990
-- verified free on main 7391012dc86d, in reservations, and among the
-- 11 engines PRs. This migration is order-insensitive (live drift
-- guard), so running first in the 999999x block changes nothing.
--
-- Census first (local, 2026-12-28, every db/sql file on main
-- 7391012dc86d read in numeric migration order, last definition wins):
-- 329 live RETURNS trigger functions; exactly ONE redundant exact-body
-- duplicate among them (pmo_stage_gates_touch = advanced_ops_touch) and
-- four more exact-body duplicate pairs among all 5,100 live functions.
-- The audit figure of 303 duplicate trigger functions does not exist as
-- identical bodies: the other trigger functions differ in body, literals
-- or columns (103 *_guard domain guards included), so merging them would
-- change domain behaviour. This migration merges the five proven
-- identical pairs to one owner each and drops the duplicate name:
--   p4b_admins()                -> notify_admin_ids()
--   pmo_report_schedule_next()  -> export_schedule_next()
--   sso_audit(...)              -> ext_audit(...)
--   report_can_manage_templates()-> report_can_manage_folders()
--   pmo_stage_gates_touch()     -> advanced_ops_touch() (triggers repointed)
-- A pair is merged only if the live catalogue still proves the two
-- bodies identical (normalised prosrc, arg types, return type,
-- volatility, security); a drifted pair is left untouched and reported.
-- Referencing function bodies are rewritten to the canonical name in
-- the same transaction; the duplicate is dropped only when no
-- dependency remains. No row is deleted; no permission is widened
-- (canonical doors keep their existing owner and grants).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.function_dedup_report (
  duplicate_name text PRIMARY KEY,
  canonical_name text NOT NULL,
  rewritten_callers int NOT NULL DEFAULT 0,
  action text NOT NULL CHECK (action IN
    ('dropped', 'kept_dependencies', 'kept_body_drift', 'absent')),
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.function_dedup_report ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.function_dedup_report FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
      AND tablename = 'function_dedup_report'
      AND policyname = 'rls_closure_select') THEN
    EXECUTE 'CREATE POLICY rls_closure_select ON public.function_dedup_report FOR SELECT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding() OR public.app_has_session())';
    EXECUTE 'CREATE POLICY rls_closure_insert ON public.function_dedup_report FOR INSERT TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_update ON public.function_dedup_report FOR UPDATE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding()) WITH CHECK (public.app_is_seeding())';
    EXECUTE 'CREATE POLICY rls_closure_delete ON public.function_dedup_report FOR DELETE TO sham_app, pmis_app, sham_migrator, pmis_migrator, sham_reset_owner, pmis_reset_owner, sham_definer, pmis_definer, sham_identity_owner, pmis_identity_owner USING (public.app_is_seeding())';
  END IF;
END $$;
REVOKE ALL ON public.function_dedup_report FROM PUBLIC;

-- Live census of exact-body duplicates (same arg types, return type,
-- volatility, security and normalised body, different name). The
-- migration self-check below is its caller; the engines reports can
-- read it the same way.
CREATE OR REPLACE FUNCTION public.exact_duplicate_functions()
RETURNS TABLE (first_name text, second_name text, arg_types text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT a.proname, b.proname, pg_get_function_identity_arguments(a.oid)
    FROM pg_proc a
    JOIN pg_proc b
      ON b.pronamespace = a.pronamespace
     AND b.proname > a.proname
     AND b.proargtypes = a.proargtypes
     AND b.prorettype = a.prorettype
     AND b.provolatile = a.provolatile
     AND b.prosecdef = a.prosecdef
     AND b.prokind = 'f'
     AND regexp_replace(b.prosrc, '\s+', ' ', 'g')
         = regexp_replace(a.prosrc, '\s+', ' ', 'g')
    JOIN pg_namespace ns ON ns.oid = a.pronamespace AND ns.nspname = 'public'
   WHERE a.prokind = 'f'
   ORDER BY 1, 2
$$;

DO $$
DECLARE
  pair record; dup_oid oid; can_oid oid; caller record; trg record;
  rewritten int; remaining int; act text; def text; newdef text;
BEGIN
  FOR pair IN
    SELECT * FROM (VALUES
      ('p4b_admins', 'notify_admin_ids', '()'),
      ('pmo_report_schedule_next', 'export_schedule_next',
       '(jsonb, timestamptz)'),
      ('sso_audit', 'ext_audit',
       '(text, text, text, jsonb, jsonb, text)'),
      ('report_can_manage_templates', 'report_can_manage_folders', '()'),
      ('pmo_stage_gates_touch', 'advanced_ops_touch', '()')
    ) AS t(dup, canonical, sig)
  LOOP
    dup_oid := to_regprocedure('public.' || pair.dup || pair.sig);
    can_oid := to_regprocedure('public.' || pair.canonical || pair.sig);
    rewritten := 0;
    IF dup_oid IS NULL OR can_oid IS NULL THEN
      act := 'absent';
    ELSIF EXISTS (
      SELECT 1 FROM pg_proc d, pg_proc c
       WHERE d.oid = dup_oid AND c.oid = can_oid
         AND (d.proargtypes <> c.proargtypes
           OR d.prorettype <> c.prorettype
           OR d.provolatile <> c.provolatile
           OR d.prosecdef <> c.prosecdef
           OR regexp_replace(d.prosrc, '\s+', ' ', 'g')
              <> regexp_replace(c.prosrc, '\s+', ' ', 'g'))) THEN
      -- Bodies drifted since the census: never merge unlike logic.
      act := 'kept_body_drift';
      RAISE NOTICE 'dedup % -> %: bodies differ live, kept both',
        pair.dup, pair.canonical;
    ELSE
      -- Repoint triggers first (the touch pair), preserving each
      -- trigger definition exactly apart from the function name.
      FOR trg IN
        SELECT t.tgname, c.relname AS tbl, pg_get_triggerdef(t.oid) AS def
          FROM pg_trigger t
          JOIN pg_class c ON c.oid = t.tgrelid
         WHERE t.tgfoid = dup_oid AND NOT t.tgisinternal
      LOOP
        EXECUTE format('DROP TRIGGER %I ON public.%I', trg.tgname, trg.tbl);
        EXECUTE regexp_replace(trg.def,
          '\m' || pair.dup || '(\s*\()', pair.canonical || '\1', 'g');
        rewritten := rewritten + 1;
      END LOOP;
      -- Rewrite referencing function bodies to the canonical door.
      FOR caller IN
        SELECT p.oid FROM pg_proc p
          JOIN pg_namespace ns
            ON ns.oid = p.pronamespace AND ns.nspname = 'public'
         WHERE p.prokind = 'f'
           AND p.oid NOT IN (dup_oid, can_oid)
           AND p.prosrc ~ ('\m' || pair.dup || '\s*\(')
      LOOP
        def := pg_get_functiondef(caller.oid);
        newdef := regexp_replace(def,
          '\m' || pair.dup || '(\s*\()', pair.canonical || '\1', 'g');
        IF newdef <> def THEN
          EXECUTE newdef;
          rewritten := rewritten + 1;
        END IF;
      END LOOP;
      SELECT count(*) INTO remaining
        FROM pg_depend dep
       WHERE dep.refobjid = dup_oid
         AND dep.deptype IN ('n', 'a')
         AND NOT (dep.classid = 'pg_proc'::regclass::oid
                  AND dep.objid = dup_oid);
      IF remaining = 0 THEN
        EXECUTE format('DROP FUNCTION public.%I%s', pair.dup, pair.sig);
        act := 'dropped';
      ELSE
        act := 'kept_dependencies';
        RAISE NOTICE 'dedup % -> %: % dependencies remain, kept name',
          pair.dup, pair.canonical, remaining;
      END IF;
    END IF;
    INSERT INTO public.function_dedup_report
      (duplicate_name, canonical_name, rewritten_callers, action)
    VALUES (pair.dup, pair.canonical, rewritten, act)
    ON CONFLICT (duplicate_name) DO UPDATE
      SET canonical_name = EXCLUDED.canonical_name,
          rewritten_callers = EXCLUDED.rewritten_callers,
          action = EXCLUDED.action, recorded_at = now();
    RAISE NOTICE 'dedup % -> %: % (% callers rewritten)',
      pair.dup, pair.canonical, act, rewritten;
  END LOOP;
END $$;

DO $$
DECLARE n int;
BEGIN
  SELECT count(*) INTO n FROM public.exact_duplicate_functions();
  RAISE NOTICE 'exact-body duplicate function pairs remaining: %', n;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.exact_duplicate_functions() OWNER TO pmis_definer;
    GRANT SELECT ON public.function_dedup_report TO pmis_definer;
  END IF;
  REVOKE ALL ON FUNCTION public.exact_duplicate_functions() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.exact_duplicate_functions()
      TO pmis_app;
    GRANT SELECT ON public.function_dedup_report TO pmis_app;
  END IF;
END $$;

-- Late binding for 12844 (same carrier): warehouse.auto_pr registration.
-- Fresh-install order runs 12844 before 9639 creates settings_registry,
-- so 12844 guards its registration and this migration (sorts after 9639)
-- re-asserts it; ON CONFLICT keeps an existing registration untouched.
DO $reg99999982$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                  WHERE table_schema = 'public' AND table_name = 'settings_registry'
                    AND column_name = 'editor') THEN
    EXECUTE $ins99999982$INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('warehouse.auto_pr', 'registers', 'object',
   '{"enabled":false,"scope":"CW","max_value_per_draft":0,"finance_role":"FINANCE","unit_prices":{}}'::jsonb,
   'admin_save_setting', '/admin/settings/registers',
   'Warehouse shortage to purchase request (12844): enable switch, procurement scope, draft value cap, finance role, per-item unit prices by item_code.',
   'warehouse auto pr (12844)', now(), ARRAY['global'],
   '{"required_keys":["enabled","scope","max_value_per_draft","finance_role"]}'::jsonb,
   '{"control":"json","section":"registers/warehouse-auto-pr","label_en":"Warehouse auto PR","label_ar":"طلب شراء تلقائي من المستودع","order":844}'::jsonb,
   '{"reason_required":true,"step_up":true,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/warehouse","en":"Warehouse","ar":"المستودع"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;$ins99999982$;
  END IF;
END $reg99999982$;

-- Data reset coverage: KEEP (migration-time dedup evidence, no site data),
-- next to auth_pending. data_reset_plan() is patched in place, never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''function_dedup_report''' IN def) = 0 THEN
    IF position('''auth_pending'',' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor auth_pending was not found'; END IF;
    EXECUTE replace(def, '''auth_pending'',', '''auth_pending'', ''function_dedup_report'',');
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.function_dedup_report TO pmis_reset_owner;
