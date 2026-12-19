-- PMO register unification (Master decision 397, items 7+8+9): warehouse, stock movement and stocktake
-- stay ONE central register under PMO (register_key 'warehouse'; no second register, no balance mixing),
-- two perspectives: PMO sees all allowed, a project sees only its allocated stock/movements/counts,
-- filtered server- and database-side. The three records are the document families of that one register:
--   warehouse  = pl/open (central stock in), movement = te_dn/cw_dn/te_rn/cw_rn, stocktake = adj.
-- Mandatory linkage for every one of the three, enforced in the register itself (required fields, so a
-- record cannot validate/submit without them) and mirrored onto wh_movements by trigger, where a CHECK
-- keeps the linkage all-or-nothing and a RESTRICTIVE policy isolates rows by project:
--   project_ref + plan_item_ref + pmo_request_ref + responsible_user + due_date
--   (+ movement_source_ref/movement_destination_ref on a movement, stocktake_ref on a stocktake).
-- Lexicographic migration order: 12614 sorts before projects (2640), project_members (7226) and the
-- project-isolation helpers (9432), so every reference to those is late-bound (plpgsql + dynamic SQL,
-- guarded by to_regclass/to_regprocedure); before they exist the isolation helper allows, afterwards it
-- enforces. Mirror: apps/api/prisma/migrations/12614_pmo_unification_warehouse/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions
SET rules = rules || '{"owner_unit":"PMO","pmo_unification":{"decision":397,"one_register":true,"two_perspectives":true,"project_filtered_view":true,"mandatory_fields":["project_ref","plan_item_ref","pmo_request_ref","responsible_user","due_date"],"records":{"warehouse":{"record_types":["pl","open"],"table":"wh_movements"},"movement":{"record_types":["te_dn","cw_dn","te_rn","cw_rn"],"table":"wh_movements","extra_mandatory_fields":["movement_source_ref","movement_destination_ref"]},"stocktake":{"record_types":["adj"],"table":"wh_movements","extra_mandatory_fields":["stocktake_ref"]}}}}'::jsonb
WHERE register_key IN ('warehouse');

-- The five linkage fields are required on the one register (so warehouse, movement and stocktake
-- documents alike cannot validate without project/plan/request/responsible/due date) and the project
-- shows in the list. ON CONFLICT DO UPDATE, not DO NOTHING: a database that already seeded these
-- fields as optional is corrected to mandatory, never left optional.
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('warehouse', 'project_ref', 'Project', 'المشروع', 'text', true, false, false, NULL, true, 'PMO unification', 901, NULL),
  ('warehouse', 'plan_item_ref', 'Plan Item', 'بند الخطة', 'text', true, false, false, NULL, false, 'PMO unification', 902, NULL),
  ('warehouse', 'pmo_request_ref', 'Unified PMO Request', 'الطلب الموحد', 'text', true, false, false, NULL, false, 'PMO unification', 903, NULL),
  ('warehouse', 'responsible_user', 'Responsible', 'المسؤول', 'user', true, false, false, NULL, false, 'PMO unification', 904, NULL),
  ('warehouse', 'due_date', 'Due Date', 'المهلة', 'date', true, false, false, NULL, false, 'PMO unification', 905, NULL),
  ('warehouse', 'movement_source_ref', 'Movement Source', 'مصدر الحركة', 'text', false, false, false, NULL, false, 'PMO unification', 906, NULL),
  ('warehouse', 'movement_destination_ref', 'Movement Destination', 'وجهة الحركة', 'text', false, false, false, NULL, false, 'PMO unification', 907, NULL),
  ('warehouse', 'stocktake_ref', 'Stocktake', 'الجرد', 'text', false, false, false, NULL, false, 'PMO unification', 908, NULL)
ON CONFLICT (register_key, code) DO UPDATE
  SET label_en = EXCLUDED.label_en, label_ar = EXCLUDED.label_ar, field_type = EXCLUDED.field_type,
      required = EXCLUDED.required, in_list = EXCLUDED.in_list, section = EXCLUDED.section,
      sort_order = EXCLUDED.sort_order;

-- The same linkage, as columns on the movement/stocktake table, so isolation and the CHECK below act
-- on data, not only on the register document JSON.
ALTER TABLE wh_movements
  ADD COLUMN IF NOT EXISTS project_ref text,
  ADD COLUMN IF NOT EXISTS plan_item_ref text,
  ADD COLUMN IF NOT EXISTS pmo_request_ref text,
  ADD COLUMN IF NOT EXISTS responsible_user text,
  ADD COLUMN IF NOT EXISTS due_date date,
  ADD COLUMN IF NOT EXISTS movement_source_ref text,
  ADD COLUMN IF NOT EXISTS movement_destination_ref text,
  ADD COLUMN IF NOT EXISTS stocktake_ref text;
CREATE INDEX IF NOT EXISTS wh_movements_project_ref_idx ON wh_movements (project_ref) WHERE project_ref IS NOT NULL;

-- Project isolation for one warehouse row, late-bound (see the header): while project isolation is
-- off, or its helpers do not exist yet in lexicographic order, everything is allowed exactly as
-- before; when it is on, a row is allowed only for a System Admin, a background job context, or a
-- member of the row's project (matched by project code or id, the two forms project_ref can carry).
-- A row with no project_ref falls back to its site's project; a global row with neither (an
-- unallocated receipt/stocktake) is PMO/admin only while isolation is on -- it never leaks to a
-- project. The seed path is tested in the policy expression, not here: inside this SECURITY DEFINER
-- helper current_user is the owner, so app_is_seeding() would always be false (the 9432 rule).
CREATE OR REPLACE FUNCTION public.wh_pmo_project_allows(p_project_ref text, p_site uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE
  on_ boolean;
  ok boolean;
BEGIN
  IF to_regprocedure('public.app_project_isolation_on()') IS NULL THEN RETURN true; END IF;
  EXECUTE 'SELECT public.app_project_isolation_on()' INTO on_;
  IF NOT coalesce(on_, false) THEN RETURN true; END IF;
  IF to_regprocedure('public.app_actor_is_system_admin()') IS NOT NULL THEN
    EXECUTE 'SELECT coalesce(public.app_actor_is_system_admin(), false)' INTO ok;
    IF ok THEN RETURN true; END IF;
  END IF;
  IF to_regprocedure('public.app_project_job_context()') IS NOT NULL THEN
    EXECUTE 'SELECT public.app_project_job_context()' INTO ok;
    IF ok THEN RETURN true; END IF;
  END IF;
  IF nullif(btrim(coalesce(p_project_ref, '')), '') IS NOT NULL THEN
    IF to_regclass('public.projects') IS NULL OR to_regprocedure('public.app_project_visible(uuid)') IS NULL THEN
      RETURN false;
    END IF;
    EXECUTE 'SELECT EXISTS (SELECT 1 FROM public.projects p WHERE (p.code = $1 OR p.id::text = $1) AND public.app_project_visible(p.id))'
      INTO ok USING btrim(p_project_ref);
    RETURN coalesce(ok, false);
  END IF;
  IF p_site IS NOT NULL AND to_regprocedure('public.app_site_project_visible(uuid)') IS NOT NULL THEN
    EXECUTE 'SELECT public.app_site_project_visible($1)' INTO ok USING p_site;
    RETURN coalesce(ok, false);
  END IF;
  RETURN false;
END $fn$;

-- A movement line follows its movement (warehouse, movement and stocktake lines alike).
CREATE OR REPLACE FUNCTION public.wh_pmo_movement_allows(p_movement uuid) RETURNS boolean
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE
  ref text;
  site uuid;
BEGIN
  SELECT m.project_ref, m.site_id INTO ref, site FROM public.wh_movements m WHERE m.id = p_movement;
  IF NOT FOUND THEN RETURN public.wh_pmo_project_allows(NULL, NULL); END IF;
  RETURN public.wh_pmo_project_allows(ref, site);
END $fn$;

-- Keep wh_movements' linkage columns in step with the register document: a movement/stocktake row
-- takes project/plan/request/responsible/due date from its document data, and its source/destination
-- (and, for a stocktake, its stocktake reference) from the document or from the movement itself.
CREATE OR REPLACE FUNCTION public.wh_pmo_linkage_sync() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $fn$
DECLARE
  d jsonb;
BEGIN
  IF TG_TABLE_NAME = 'register_records' THEN
    IF NEW.register_key = 'warehouse' THEN
      -- Only a complete linkage is mirrored (a partial draft stays in the document, where the
      -- required fields block its submit; the table CHECK stays all-or-nothing).
      UPDATE public.wh_movements m SET
        project_ref = CASE WHEN nullif(btrim(NEW.data ->> 'project_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'plan_item_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'pmo_request_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'responsible_user'), '') IS NOT NULL
                            AND NEW.data ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$'
                           THEN nullif(btrim(NEW.data ->> 'project_ref'), '') END,
        plan_item_ref = CASE WHEN nullif(btrim(NEW.data ->> 'project_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'plan_item_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'pmo_request_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'responsible_user'), '') IS NOT NULL
                            AND NEW.data ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$'
                           THEN nullif(btrim(NEW.data ->> 'plan_item_ref'), '') END,
        pmo_request_ref = CASE WHEN nullif(btrim(NEW.data ->> 'project_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'plan_item_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'pmo_request_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'responsible_user'), '') IS NOT NULL
                            AND NEW.data ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$'
                           THEN nullif(btrim(NEW.data ->> 'pmo_request_ref'), '') END,
        responsible_user = CASE WHEN nullif(btrim(NEW.data ->> 'project_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'plan_item_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'pmo_request_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'responsible_user'), '') IS NOT NULL
                            AND NEW.data ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$'
                           THEN nullif(btrim(NEW.data ->> 'responsible_user'), '') END,
        due_date = CASE WHEN nullif(btrim(NEW.data ->> 'project_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'plan_item_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'pmo_request_ref'), '') IS NOT NULL
                            AND nullif(btrim(NEW.data ->> 'responsible_user'), '') IS NOT NULL
                            AND NEW.data ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$'
                           THEN (NEW.data ->> 'due_date')::date END,
        movement_source_ref = coalesce(nullif(btrim(NEW.data ->> 'movement_source_ref'), ''), m.movement_source_ref),
        movement_destination_ref = coalesce(nullif(btrim(NEW.data ->> 'movement_destination_ref'), ''), m.movement_destination_ref),
        stocktake_ref = coalesce(nullif(btrim(NEW.data ->> 'stocktake_ref'), ''), m.stocktake_ref)
      WHERE m.entity_id = NEW.entity_id;
    END IF;
    RETURN NEW;
  END IF;
  SELECT r.data INTO d FROM public.register_records r
   WHERE r.entity_id = NEW.entity_id AND r.register_key = 'warehouse'
   ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1;
  IF d IS NOT NULL
     AND nullif(btrim(d ->> 'project_ref'), '') IS NOT NULL
     AND nullif(btrim(d ->> 'plan_item_ref'), '') IS NOT NULL
     AND nullif(btrim(d ->> 'pmo_request_ref'), '') IS NOT NULL
     AND nullif(btrim(d ->> 'responsible_user'), '') IS NOT NULL
     AND d ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$' THEN
    NEW.project_ref := nullif(btrim(d ->> 'project_ref'), '');
    NEW.plan_item_ref := nullif(btrim(d ->> 'plan_item_ref'), '');
    NEW.pmo_request_ref := nullif(btrim(d ->> 'pmo_request_ref'), '');
    NEW.responsible_user := nullif(btrim(d ->> 'responsible_user'), '');
    NEW.due_date := (d ->> 'due_date')::date;
  END IF;
  IF d IS NOT NULL THEN
    NEW.movement_source_ref := coalesce(nullif(btrim(d ->> 'movement_source_ref'), ''), NEW.movement_source_ref);
    NEW.movement_destination_ref := coalesce(nullif(btrim(d ->> 'movement_destination_ref'), ''), NEW.movement_destination_ref);
    NEW.stocktake_ref := coalesce(nullif(btrim(d ->> 'stocktake_ref'), ''), NEW.stocktake_ref);
  END IF;
  NEW.movement_source_ref := coalesce(NEW.movement_source_ref,
    CASE WHEN NEW.kind = 'return' THEN NEW.site_id::text WHEN NEW.kind = 'receipt' THEN 'supplier' ELSE 'warehouse' END);
  NEW.movement_destination_ref := coalesce(NEW.movement_destination_ref,
    CASE WHEN NEW.kind = 'issue' THEN NEW.site_id::text ELSE 'warehouse' END);
  IF NEW.kind = 'adjustment' THEN
    NEW.stocktake_ref := coalesce(NEW.stocktake_ref, nullif(btrim(coalesce(d ->> 'doc_no', '')), ''), NEW.entity_id::text);
  END IF;
  RETURN NEW;
END $fn$;

DROP TRIGGER IF EXISTS b_wh_pmo_linkage ON wh_movements;
CREATE TRIGGER b_wh_pmo_linkage BEFORE INSERT OR UPDATE ON wh_movements
  FOR EACH ROW EXECUTE FUNCTION public.wh_pmo_linkage_sync();
DROP TRIGGER IF EXISTS z_wh_pmo_linkage_sync ON register_records;
CREATE TRIGGER z_wh_pmo_linkage_sync AFTER INSERT OR UPDATE OF data ON register_records
  FOR EACH ROW WHEN (NEW.register_key = 'warehouse') EXECUTE FUNCTION public.wh_pmo_linkage_sync();

-- Definer ownership (the repo convention), whichever definer role this database already has.
DO $do$
DECLARE
  owner_role text;
  f text;
BEGIN
  SELECT rolname INTO owner_role FROM pg_roles
   WHERE rolname IN ('sham_definer', 'pmis_definer')
   ORDER BY CASE rolname WHEN 'sham_definer' THEN 0 ELSE 1 END LIMIT 1;
  IF owner_role IS NOT NULL THEN
    FOREACH f IN ARRAY ARRAY['public.wh_pmo_project_allows(text,uuid)',
                             'public.wh_pmo_movement_allows(uuid)',
                             'public.wh_pmo_linkage_sync()'] LOOP
      EXECUTE format('ALTER FUNCTION %s OWNER TO %I', f, owner_role);
    END LOOP;
    EXECUTE format('GRANT SELECT, UPDATE ON public.wh_movements TO %I', owner_role);
    EXECUTE format('GRANT SELECT ON public.register_records TO %I', owner_role);
    IF to_regclass('public.projects') IS NOT NULL THEN
      EXECUTE format('GRANT SELECT ON public.projects, public.project_members, public.sites TO %I', owner_role);
    END IF;
  END IF;
END $do$;

-- Backfill only complete linkage already present in document data (the optional era); a partial
-- linkage is never promoted, and the CHECK below then validates on every existing row.
UPDATE wh_movements m SET
  project_ref = nullif(btrim(r.data ->> 'project_ref'), ''),
  plan_item_ref = nullif(btrim(r.data ->> 'plan_item_ref'), ''),
  pmo_request_ref = nullif(btrim(r.data ->> 'pmo_request_ref'), ''),
  responsible_user = nullif(btrim(r.data ->> 'responsible_user'), ''),
  due_date = (r.data ->> 'due_date')::date
FROM register_records r
WHERE r.entity_id = m.entity_id AND r.register_key = 'warehouse' AND r.is_current
  AND nullif(btrim(r.data ->> 'project_ref'), '') IS NOT NULL
  AND nullif(btrim(r.data ->> 'plan_item_ref'), '') IS NOT NULL
  AND nullif(btrim(r.data ->> 'pmo_request_ref'), '') IS NOT NULL
  AND nullif(btrim(r.data ->> 'responsible_user'), '') IS NOT NULL
  AND r.data ->> 'due_date' ~ '^\d{4}-\d{2}-\d{2}$';

-- All-or-nothing linkage on the table itself: a warehouse/movement/stocktake row either carries the
-- full mandatory linkage (plus source/destination, and the stocktake reference on a stocktake) or
-- none of it (a legacy/draft row the required register fields will complete before it can submit).
DO $do$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                  WHERE conname = 'wh_movements_pmo_linkage_ck'
                    AND conrelid = 'public.wh_movements'::regclass) THEN
    ALTER TABLE wh_movements ADD CONSTRAINT wh_movements_pmo_linkage_ck CHECK (
      (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
       AND responsible_user IS NULL AND due_date IS NULL)
      OR
      (nullif(btrim(project_ref), '') IS NOT NULL
       AND nullif(btrim(plan_item_ref), '') IS NOT NULL
       AND nullif(btrim(pmo_request_ref), '') IS NOT NULL
       AND nullif(btrim(responsible_user), '') IS NOT NULL
       AND due_date IS NOT NULL
       AND nullif(btrim(movement_source_ref), '') IS NOT NULL
       AND nullif(btrim(movement_destination_ref), '') IS NOT NULL
       AND (kind <> 'adjustment' OR nullif(btrim(stocktake_ref), '') IS NOT NULL))
    );
  END IF;
END $do$;

-- Project-restricted isolation on the three tables (RESTRICTIVE: it can only narrow the existing
-- region policies, never widen them; the seed path stays exempt, tested here in the policy).
DROP POLICY IF EXISTS pmo_project_isolation ON wh_movements;
CREATE POLICY pmo_project_isolation ON wh_movements AS RESTRICTIVE FOR ALL
  USING (public.app_is_seeding() OR public.wh_pmo_project_allows(project_ref, site_id))
  WITH CHECK (public.app_is_seeding() OR public.wh_pmo_project_allows(project_ref, site_id));
DROP POLICY IF EXISTS pmo_project_isolation ON wh_movement_lines;
CREATE POLICY pmo_project_isolation ON wh_movement_lines AS RESTRICTIVE FOR ALL
  USING (public.app_is_seeding() OR public.wh_pmo_movement_allows(movement_id))
  WITH CHECK (public.app_is_seeding() OR public.wh_pmo_movement_allows(movement_id));
DROP POLICY IF EXISTS pmo_project_isolation ON register_records;
CREATE POLICY pmo_project_isolation ON register_records AS RESTRICTIVE FOR ALL
  USING (register_key <> 'warehouse' OR public.app_is_seeding()
         OR public.wh_pmo_project_allows(data ->> 'project_ref', site_id))
  WITH CHECK (register_key <> 'warehouse' OR public.app_is_seeding()
         OR public.wh_pmo_project_allows(data ->> 'project_ref', site_id));

SELECT tpl_sync_all();
