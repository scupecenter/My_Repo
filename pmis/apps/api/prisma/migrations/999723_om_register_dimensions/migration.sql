-- 999723_om_register_dimensions (O&M 4/8): shared-register dimensions and one custody scope for the whole platform.
-- Mirror: apps/api/prisma/migrations/999723_om_register_dimensions/migration.sql (kept byte-identical).
--
-- WHAT THIS ADDS, AND WHY THERE IS EXACTLY ONE OF EACH:
--   * The shared registers already live in ONE table (register_records, one row per version of a logical record).
--     This migration copies no register and creates no parallel register: it adds the shared dimensions
--     owning_unit / work_type / cost_class and the work-order hierarchy parent_work_order_id as real columns on
--     that one table, backfills them from the values already carried in data / register defaults / the creator's
--     department, indexes them, and keeps them derived on every later write by one trigger.
--   * Custody scope (which owning unit a row belongs to, and who may see it) is ONE rule, defined once here
--     (om_custody_visible and friends) and applied as a RESTRICTIVE row-level-security policy to register_records
--     and to every platform surface table that carries a custody unit or a link to a register record:
--     notifications, reports / Report Center, export, rules (alert/contractor/template/SLA/phase-gate/
--     scenario/register rules, fires and runs), dashboard share links, QR labels/scans, Warehouse,
--     projects/sites/tasks/calendars, automation and outbox, search, audit, documents,
--     integrations, Connect, AI/Ask. No service keeps its own copy of the rule; the API reads the same rule
--     through src/common/custody-scope.ts, which only builds the SQL call to these functions.
--   * FORCE ROW LEVEL SECURITY is (re)asserted on every table the custody policy lands on, so the table owner
--     is bound by the same rule as the application role.
--
-- ACTIVATION: off by default, like project isolation (9432). Nothing narrows until an admin turns on
-- Settings > om.custody_scope ({"enabled": true}); "enforce": false is shadow mode (dimensions and backfill
-- still apply, visibility does not narrow). A malformed enforce value fails closed (enforced), a malformed
-- enabled value fails safe (off), so a bad manual edit can only tighten, never widen. While enforced, a row
-- whose owning_unit is set is visible only to an actor of that unit (the actor's department code, plus any
-- extra units an admin grants in om.custody_scope.user_units), to a System Admin, to a background job context
-- (no person, via 'job' with a job name, as in 9432), and to the seed/migration path. A row with no owning
-- unit is shared and stays visible: unassigned is not another unit's custody.
--
-- Item 35 (2026-12-26): register_records.project_id is NOT added. The
-- project of a register record is already derived in exactly one way
-- (registers.service oneProjectScope/projectReach: site_id ->
-- sites.project_id, plus project_register_links), so a stored
-- project_id column would be a second, driftable copy of that
-- derivation. No gap was proven that the derivation cannot answer.
-- Parallel custody/governance surfaces are removed from the custody
-- surface list: custody_transfers (999721/999722) is the one custody
-- ledger and steering_* the one governance door, so no parallel table
-- is scoped, created or kept alive here.
--
-- Additive and safe to repeat. Tables that do not exist yet, or that have no row-level security of their own
-- (a restrictive policy alone would deny every read), are skipped by om_apply_custody_scope() and reported in
-- its result; re-running that one function after such a table gains its own policies applies the custody rule.

-- ---------------------------------------------------------------------------
-- 1. Settings: the dimension catalogue and the custody switch (settings-driven, admin-editable, no code change)
-- ---------------------------------------------------------------------------
INSERT INTO public.settings (key, value, description, updated_at) VALUES
  ('om.register_dimensions',
   '{"owning_units": ["delivery", "om", "pmo", "project"], "work_types": ["construction", "corrective", "preventive", "emergency", "inspection", "work_order"], "cost_classes": ["capex", "opex"], "register_defaults": {}}'::jsonb,
   'Shared-register dimensions (999723): allowed owning_unit / work_type / cost_class values (empty list = any well-formed code) and per-register defaults used by backfill and derivation.', now()),
  ('om.custody_scope',
   '{"enabled": false, "enforce": true, "user_units": {}}'::jsonb,
   'Custody scope (999723): when enabled and enforced, a row owned by a unit is visible only to actors of that unit (department code plus user_units grants), System Admins, job contexts and the seed path, on every platform surface.', now())
ON CONFLICT (key) DO NOTHING;

-- Settings unification: both keys are guarded like every other om.* key
-- (4481 pattern), so only the owner door may write them.
DO $$
DECLARE k text; suffix text;
BEGIN
  FOREACH k IN ARRAY ARRAY['om.register_dimensions', 'om.custody_scope'] LOOP
    suffix := replace(split_part(k, '.', 2), '-', '_');
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_' || suffix AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE INSERT ON public.settings FOR EACH ROW WHEN (NEW.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()',
                     'b_settings_om_' || suffix, k);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_' || suffix || '_update' AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.settings FOR EACH ROW WHEN (OLD.key = %L OR NEW.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()',
                     'b_settings_om_' || suffix || '_update', k, k);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'b_settings_om_' || suffix || '_delete' AND NOT tgisinternal) THEN
      EXECUTE format('CREATE TRIGGER %I BEFORE DELETE ON public.settings FOR EACH ROW WHEN (OLD.key = %L) EXECUTE FUNCTION public.settings_guarded_keys()',
                     'b_settings_om_' || suffix || '_delete', k);
    END IF;
  END LOOP;
END $$;

DO $$ BEGIN
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    INSERT INTO public.settings_registry
      (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
      ('om.register_dimensions', 'om', 'object',
       '{"owning_units": ["delivery", "om", "pmo", "project"], "work_types": ["construction", "corrective", "preventive", "emergency", "inspection", "work_order"], "cost_classes": ["capex", "opex"], "register_defaults": {}}'::jsonb,
       'admin_save_setting', '/admin/settings/registers/dimensions',
       'Shared-register dimensions (999723): owning_unit, work_type, cost_class catalogues and per-register defaults.',
       'om shared register dimensions (999723)', now(), ARRAY['global'],
       '{"required_keys":["owning_units","work_types","cost_classes","register_defaults"]}'::jsonb,
       '{"control":"json","section":"registers","label_en":"Shared register dimensions","label_ar":"أبعاد السجلات المشتركة","order":74}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/registers/dimensions","en":"Dimensions & custody","ar":"الأبعاد والعهدة"}]'::jsonb),
      ('om.custody_scope', 'om', 'object',
       '{"enabled": false, "enforce": true, "user_units": {}}'::jsonb,
       'admin_save_setting', '/admin/settings/registers/dimensions',
       'Custody scope (999723): one owning-unit visibility rule for registers, notifications, reports, export, rules, dashboard, QR, Warehouse, projects, automation, search, audit, documents, integrations, Connect and AI/Ask.',
       'om shared register dimensions (999723)', now(), ARRAY['global'],
       '{"required_keys":["enabled","enforce","user_units"]}'::jsonb,
       '{"control":"json","section":"registers","label_en":"Custody scope","label_ar":"نطاق العهدة","order":75}'::jsonb,
       '{"reason_required":true,"step_up":false,"confirm":false}'::jsonb,
       '[{"surface":"web","route":"/admin/settings/registers/dimensions","en":"Dimensions & custody","ar":"الأبعاد والعهدة"}]'::jsonb)
    ON CONFLICT (key) DO UPDATE SET screen = EXCLUDED.screen, consumers = EXCLUDED.consumers, editor = EXCLUDED.editor;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 2. The shared dimensions on the one register table (no register is copied)
-- ---------------------------------------------------------------------------
ALTER TABLE public.register_records
  ADD COLUMN IF NOT EXISTS owning_unit text,
  ADD COLUMN IF NOT EXISTS work_type text,
  ADD COLUMN IF NOT EXISTS cost_class text,
  ADD COLUMN IF NOT EXISTS parent_work_order_id uuid;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'register_records_owning_unit_check') THEN
    ALTER TABLE public.register_records ADD CONSTRAINT register_records_owning_unit_check
      CHECK (owning_unit IS NULL OR owning_unit ~ '^[a-z0-9][a-z0-9_-]{0,63}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'register_records_work_type_check') THEN
    ALTER TABLE public.register_records ADD CONSTRAINT register_records_work_type_check
      CHECK (work_type IS NULL OR work_type ~ '^[a-z0-9][a-z0-9_-]{0,63}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'register_records_cost_class_check') THEN
    ALTER TABLE public.register_records ADD CONSTRAINT register_records_cost_class_check
      CHECK (cost_class IS NULL OR cost_class ~ '^[a-z0-9][a-z0-9_-]{0,63}$');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'register_records_parent_work_order_check') THEN
    ALTER TABLE public.register_records ADD CONSTRAINT register_records_parent_work_order_check
      CHECK (parent_work_order_id IS NULL OR parent_work_order_id <> entity_id);
  END IF;
END $$;

COMMENT ON COLUMN public.register_records.owning_unit IS
  'Custody dimension (999723): the unit that owns this record (department code or an om.register_dimensions owning_units code). NULL = shared/unassigned.';
COMMENT ON COLUMN public.register_records.work_type IS
  'Shared dimension (999723): approved work types construction / corrective / preventive / emergency / inspection / work_order (Settings om.register_dimensions catalogue; a value outside the catalogue is refused).';
COMMENT ON COLUMN public.register_records.cost_class IS
  'Shared dimension (999723): CAPEX / OPEX only, stored capex / opex (Settings om.register_dimensions catalogue; a value outside the catalogue is refused).';
COMMENT ON COLUMN public.register_records.parent_work_order_id IS
  'Work-order hierarchy (999723): entity_id of the parent work order (corrective_work_orders, procurement wo, or work_type work_order). Never the record itself, never a cycle.';

CREATE INDEX IF NOT EXISTS register_records_owning_unit_idx
  ON public.register_records (owning_unit, register_key, state) WHERE owning_unit IS NOT NULL;
CREATE INDEX IF NOT EXISTS register_records_work_type_idx
  ON public.register_records (work_type, register_key, state) WHERE work_type IS NOT NULL;
CREATE INDEX IF NOT EXISTS register_records_cost_class_idx
  ON public.register_records (cost_class, register_key, state) WHERE cost_class IS NOT NULL;
CREATE INDEX IF NOT EXISTS register_records_custody_dimensions_idx
  ON public.register_records (owning_unit, work_type, cost_class) WHERE owning_unit IS NOT NULL;
CREATE INDEX IF NOT EXISTS register_records_parent_work_order_idx
  ON public.register_records (parent_work_order_id) WHERE parent_work_order_id IS NOT NULL;

-- Normalise a dimension code from free text; anything not well-formed becomes NULL (never a guessed value).
CREATE OR REPLACE FUNCTION public.om_dimension_code(p_value text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN lower(btrim(coalesce(p_value, ''))) ~ '^[a-z0-9][a-z0-9_-]{0,63}$'
              THEN lower(btrim(p_value)) END
$$;


-- A dimension value is accepted only when the Settings catalogue allows it (empty/absent list = any
-- well-formed code, for owning units an admin has not catalogued yet). Work types and cost classes ship
-- with the approved catalogue (construction/corrective/preventive/emergency/inspection/work_order and
-- capex/opex), so an unapproved value derives to NULL from data and is refused as an explicit column.
CREATE OR REPLACE FUNCTION public.om_dimension_catalogued(p_value text, p_catalogue jsonb) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN p_value IS NULL THEN NULL
              WHEN p_catalogue IS NULL OR jsonb_typeof(p_catalogue) <> 'array'
                   OR jsonb_array_length(p_catalogue) = 0 THEN p_value
              WHEN EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_catalogue) c
                            WHERE public.om_dimension_code(c) = p_value) THEN p_value END
$$;

-- ---------------------------------------------------------------------------
-- 3. Backfill: data values first, then the register default, then the creator's department. Nothing is invented:
--    a record with no source for a dimension keeps NULL (shared) until an admin assigns it.
-- ---------------------------------------------------------------------------
UPDATE public.register_records r SET
  owning_unit = coalesce(
    r.owning_unit,
    public.om_dimension_code(r.data ->> 'owning_unit'),
    public.om_dimension_code(r.data ->> 'unit'),
    public.om_dimension_code(r.data ->> 'department_code'),
    public.om_dimension_code((SELECT s.value -> 'register_defaults' -> r.register_key ->> 'owning_unit'
                                FROM public.settings s WHERE s.key = 'om.register_dimensions')),
    public.om_dimension_code((SELECT d.code FROM public.users u
                                JOIN public.departments d ON d.id = u.department_id
                               WHERE u.id = r.created_by))),
  work_type = coalesce(
    r.work_type,
    public.om_dimension_code(r.data ->> 'work_type'),
    public.om_dimension_code((SELECT s.value -> 'register_defaults' -> r.register_key ->> 'work_type'
                                FROM public.settings s WHERE s.key = 'om.register_dimensions')),
    CASE WHEN r.register_key = 'corrective_work_orders' THEN 'corrective'
         WHEN r.register_key = 'procurement' AND r.record_type = 'wo' THEN 'work_order' END),
  cost_class = coalesce(
    r.cost_class,
    public.om_dimension_code(r.data ->> 'cost_class'),
    public.om_dimension_code(r.data ->> 'cost_type'),
    public.om_dimension_code((SELECT s.value -> 'register_defaults' -> r.register_key ->> 'cost_class'
                                FROM public.settings s WHERE s.key = 'om.register_dimensions'))),
  parent_work_order_id = coalesce(
    r.parent_work_order_id,
    CASE WHEN coalesce(r.data ->> 'parent_work_order_id', r.data ->> 'parent_wo_id', '')
              ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
          AND coalesce(r.data ->> 'parent_work_order_id', r.data ->> 'parent_wo_id')::uuid <> r.entity_id
          AND EXISTS (SELECT 1 FROM public.register_records p
                       WHERE p.entity_id = coalesce(r.data ->> 'parent_work_order_id', r.data ->> 'parent_wo_id')::uuid
                         AND (p.register_key = 'corrective_work_orders'
                              OR (p.register_key = 'procurement' AND p.record_type = 'wo')
                              OR p.work_type = 'work_order'))
         THEN coalesce(r.data ->> 'parent_work_order_id', r.data ->> 'parent_wo_id')::uuid END)
WHERE r.owning_unit IS NULL OR r.work_type IS NULL OR r.cost_class IS NULL OR r.parent_work_order_id IS NULL;


-- Safe backfill, second pass: a value the approved catalogue does not allow never lands (it stays NULL /
-- shared until an admin assigns an approved value); nothing already valid is touched.
UPDATE public.register_records r SET
  work_type = public.om_dimension_catalogued(r.work_type,
    (SELECT s.value -> 'work_types' FROM public.settings s WHERE s.key = 'om.register_dimensions')),
  cost_class = public.om_dimension_catalogued(r.cost_class,
    (SELECT s.value -> 'cost_classes' FROM public.settings s WHERE s.key = 'om.register_dimensions'))
WHERE r.work_type IS NOT NULL OR r.cost_class IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Derivation on every later write: the same sources as the backfill, plus parent validation
--    (must be a work order, must not close a cycle). Explicit column values always win over derived ones.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.om_register_dimensions_derive() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  defaults jsonb;
  catalogue jsonb;
  parent_text text;
  cycle boolean;
BEGIN
  SELECT s.value -> 'register_defaults' -> NEW.register_key, s.value INTO defaults, catalogue
    FROM public.settings s WHERE s.key = 'om.register_dimensions';

  NEW.owning_unit := coalesce(
    public.om_dimension_code(NEW.owning_unit),
    public.om_dimension_code(NEW.data ->> 'owning_unit'),
    public.om_dimension_code(NEW.data ->> 'unit'),
    public.om_dimension_code(NEW.data ->> 'department_code'),
    public.om_dimension_code(defaults ->> 'owning_unit'),
    public.om_dimension_code((SELECT d.code FROM public.users u
                                JOIN public.departments d ON d.id = u.department_id
                               WHERE u.id = NEW.created_by)));
  -- Approved catalogue only: an explicit column outside it is refused; an unapproved data/default value
  -- simply does not derive (the next source, or NULL/shared, wins) so legacy payloads never break a write.
  IF public.om_dimension_code(NEW.work_type) IS NOT NULL
     AND public.om_dimension_catalogued(public.om_dimension_code(NEW.work_type), catalogue -> 'work_types') IS NULL THEN
    RAISE EXCEPTION 'work_type % is not an approved work type', NEW.work_type USING ERRCODE = 'check_violation';
  END IF;
  IF public.om_dimension_code(NEW.cost_class) IS NOT NULL
     AND public.om_dimension_catalogued(public.om_dimension_code(NEW.cost_class), catalogue -> 'cost_classes') IS NULL THEN
    RAISE EXCEPTION 'cost_class % is not CAPEX or OPEX', NEW.cost_class USING ERRCODE = 'check_violation';
  END IF;
  NEW.work_type := coalesce(
    public.om_dimension_catalogued(public.om_dimension_code(NEW.work_type), catalogue -> 'work_types'),
    public.om_dimension_catalogued(public.om_dimension_code(NEW.data ->> 'work_type'), catalogue -> 'work_types'),
    public.om_dimension_catalogued(public.om_dimension_code(defaults ->> 'work_type'), catalogue -> 'work_types'),
    CASE WHEN NEW.register_key = 'corrective_work_orders' THEN 'corrective'
         WHEN NEW.register_key = 'procurement' AND NEW.record_type = 'wo' THEN 'work_order' END);
  NEW.cost_class := coalesce(
    public.om_dimension_catalogued(public.om_dimension_code(NEW.cost_class), catalogue -> 'cost_classes'),
    public.om_dimension_catalogued(public.om_dimension_code(NEW.data ->> 'cost_class'), catalogue -> 'cost_classes'),
    public.om_dimension_catalogued(public.om_dimension_code(NEW.data ->> 'cost_type'), catalogue -> 'cost_classes'),
    public.om_dimension_catalogued(public.om_dimension_code(defaults ->> 'cost_class'), catalogue -> 'cost_classes'));

  IF NEW.parent_work_order_id IS NULL THEN
    parent_text := coalesce(NEW.data ->> 'parent_work_order_id', NEW.data ->> 'parent_wo_id', '');
    IF parent_text ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       AND parent_text::uuid <> NEW.entity_id
       AND EXISTS (SELECT 1 FROM public.register_records p
                    WHERE p.entity_id = parent_text::uuid
                      AND (p.register_key = 'corrective_work_orders'
                           OR (p.register_key = 'procurement' AND p.record_type = 'wo')
                           OR p.work_type = 'work_order')) THEN
      NEW.parent_work_order_id := parent_text::uuid;
    END IF;
  END IF;

  IF NEW.parent_work_order_id IS NOT NULL THEN
    IF NEW.parent_work_order_id = NEW.entity_id THEN
      RAISE EXCEPTION 'a work order cannot be its own parent' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.register_records p
                    WHERE p.entity_id = NEW.parent_work_order_id
                      AND (p.register_key = 'corrective_work_orders'
                           OR (p.register_key = 'procurement' AND p.record_type = 'wo')
                           OR p.work_type = 'work_order')) THEN
      RAISE EXCEPTION 'parent_work_order_id must name an existing work order' USING ERRCODE = 'foreign_key_violation';
    END IF;
    -- Walk the parent chain over the latest version of each entity; reaching this entity closes a cycle.
    WITH RECURSIVE latest AS (
      SELECT DISTINCT ON (x.entity_id) x.entity_id, x.parent_work_order_id
        FROM public.register_records x
       WHERE x.entity_id <> NEW.entity_id
       ORDER BY x.entity_id, x.version_no DESC
    ), chain(entity_id, depth) AS (
      SELECT NEW.parent_work_order_id, 1
      UNION ALL
      SELECT l.parent_work_order_id, c.depth + 1
        FROM chain c JOIN latest l ON l.entity_id = c.entity_id
       WHERE l.parent_work_order_id IS NOT NULL AND c.depth < 100
    )
    SELECT EXISTS (SELECT 1 FROM chain WHERE entity_id = NEW.entity_id) INTO cycle;
    IF cycle THEN
      RAISE EXCEPTION 'parent_work_order_id would close a work-order cycle' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

-- No trigger is dropped: the derivation trigger is created once, only when absent (re-running this
-- migration, or om_apply_custody_scope(), never removes or weakens an existing guard).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger
                  WHERE tgname = 'z_om_register_dimensions_derive'
                    AND tgrelid = 'public.register_records'::regclass AND NOT tgisinternal) THEN
    CREATE TRIGGER z_om_register_dimensions_derive
      BEFORE INSERT OR UPDATE OF owning_unit, work_type, cost_class, parent_work_order_id, data, register_key, record_type, created_by
      ON public.register_records FOR EACH ROW EXECUTE FUNCTION public.om_register_dimensions_derive();
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 5. The one custody rule. Helpers are SECURITY DEFINER (owner is the definer role, BYPASSRLS, as in 9432) so
--    they can read settings / users / register_records without recursing into the policies that call them.
--    The seed path is tested in the policy expression itself, where current_user is the caller.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.om_custody_enforced() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT CASE WHEN jsonb_typeof(value -> 'enabled') = 'boolean'
                                THEN (value ->> 'enabled')::boolean ELSE false END
                          AND CASE WHEN NOT (value ? 'enforce') THEN true
                                   WHEN jsonb_typeof(value -> 'enforce') = 'boolean'
                                     THEN (value ->> 'enforce')::boolean
                                   ELSE true END
                     FROM public.settings WHERE key = 'om.custody_scope'), false)
$$;

CREATE OR REPLACE FUNCTION public.om_actor_units() RETURNS text[]
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(array_agg(DISTINCT unit), ARRAY[]::text[])
    FROM (
      SELECT public.om_dimension_code(d.code) AS unit
        FROM public.users u JOIN public.departments d ON d.id = u.department_id
       WHERE u.id = public.app_actor()
      UNION
      SELECT public.om_dimension_code(g.value)
        FROM public.settings s,
             LATERAL jsonb_array_elements_text(
               CASE WHEN jsonb_typeof(s.value -> 'user_units' -> public.app_actor()::text) = 'array'
                    THEN s.value -> 'user_units' -> public.app_actor()::text
                    ELSE '[]'::jsonb END) AS g(value)
       WHERE s.key = 'om.custody_scope'
    ) units
   WHERE unit IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.om_custody_job_context() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT public.app_ctx_user() IS NULL AND public.app_ctx_via() = 'job'
     AND nullif(public.app_ctx_get('job_name'), '') IS NOT NULL
$$;

CREATE OR REPLACE FUNCTION public.om_custody_visible(p_owning_unit text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_owning_unit IS NULL
      OR NOT (SELECT public.om_custody_enforced())
      OR public.om_custody_job_context()
      OR public.app_actor_is_system_admin()
      OR public.om_dimension_code(p_owning_unit) = ANY (public.om_actor_units())
$$;

-- Visibility of a register entity (its latest version carries the custody unit). An id that names no register
-- record is not register custody and stays governed by the surface's own policies.
CREATE OR REPLACE FUNCTION public.om_custody_visible_entity(p_entity uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_entity IS NULL
      OR NOT EXISTS (SELECT 1 FROM public.register_records r WHERE r.entity_id = p_entity)
      OR public.om_custody_visible(
           (SELECT r.owning_unit FROM public.register_records r
             WHERE r.entity_id = p_entity ORDER BY r.version_no DESC LIMIT 1))
$$;

-- Same, for a link that may name either a record version id or an entity id.
CREATE OR REPLACE FUNCTION public.om_custody_visible_record(p_record uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_record IS NULL
      OR public.om_custody_visible_entity(p_record)
      AND public.om_custody_visible(
            (SELECT r.owning_unit FROM public.register_records r WHERE r.id = p_record))
$$;

CREATE OR REPLACE FUNCTION public.om_custody_visible_entity_text(p_entity text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT CASE WHEN coalesce(p_entity, '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              THEN public.om_custody_visible_record(p_entity::uuid)
              ELSE true END
$$;

-- Visibility of an Outbox / journal subject: every register id it names must be in the actor's custody.
CREATE OR REPLACE FUNCTION public.om_custody_visible_subject(p_subject jsonb) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_subject IS NULL OR (
    public.om_custody_visible_entity_text(p_subject ->> 'entity_id')
    AND public.om_custody_visible_entity_text(p_subject ->> 'record_id')
    AND public.om_custody_visible_entity_text(p_subject ->> 'register_record_id')
    AND public.om_custody_visible(p_subject ->> 'owning_unit'))
$$;

SET check_function_bodies = off;
-- Connect / Ask thread custody: every context (or the thread itself) must be in the actor's custody.
-- SECURITY DEFINER, because a policy subquery on the context table would itself be filtered by that
-- table's row security and an other-unit context would simply disappear instead of hiding the thread.
CREATE OR REPLACE FUNCTION public.om_custody_visible_connect_thread(p_thread uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_thread IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.connect_thread_contexts c
     WHERE c.thread_id = p_thread
       AND NOT public.om_custody_visible(coalesce(c.owning_unit, NULL))
       OR (c.thread_id = p_thread AND NOT public.om_custody_visible_entity(c.entity_id)))
$$;

CREATE OR REPLACE FUNCTION public.om_custody_visible_ask_thread(p_thread uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_thread IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.ask_threads t
     WHERE t.id = p_thread AND NOT public.om_custody_visible(t.owning_unit))
$$;

-- A rule fire inherits its rule's custody unit (rules surface); no unit on the rule = shared.
CREATE OR REPLACE FUNCTION public.om_custody_visible_alert_rule(p_rule uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT p_rule IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.alert_rules r
     WHERE r.id = p_rule AND NOT public.om_custody_visible(r.owning_unit))
$$;

SET check_function_bodies = on;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.om_register_dimensions_derive() OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_connect_thread(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_ask_thread(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_alert_rule(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_enforced() OWNER TO pmis_definer;
    ALTER FUNCTION public.om_actor_units() OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_job_context() OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible(text) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_entity(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_record(uuid) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_entity_text(text) OWNER TO pmis_definer;
    ALTER FUNCTION public.om_custody_visible_subject(jsonb) OWNER TO pmis_definer;
    GRANT SELECT ON public.settings, public.users, public.departments, public.register_records TO pmis_definer;
    IF to_regclass('public.connect_thread_contexts') IS NOT NULL THEN
      GRANT SELECT ON public.connect_thread_contexts TO pmis_definer;
    END IF;
    IF to_regclass('public.ask_threads') IS NOT NULL THEN
      GRANT SELECT ON public.ask_threads TO pmis_definer;
    END IF;
    IF to_regclass('public.alert_rules') IS NOT NULL THEN
      GRANT SELECT ON public.alert_rules TO pmis_definer;
    END IF;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    GRANT SELECT ON public.settings, public.users, public.departments, public.register_records TO sham_definer;
    IF to_regclass('public.connect_thread_contexts') IS NOT NULL THEN
      GRANT SELECT ON public.connect_thread_contexts TO sham_definer;
    END IF;
    IF to_regclass('public.ask_threads') IS NOT NULL THEN
      GRANT SELECT ON public.ask_threads TO sham_definer;
    END IF;
    IF to_regclass('public.alert_rules') IS NOT NULL THEN
      GRANT SELECT ON public.alert_rules TO sham_definer;
    END IF;
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Apply the one rule to every platform surface. Each surface table either carries its own owning_unit
--    (added here, backfilled from its creator's department, indexed) or links to a register record; the
--    restrictive policy then calls the same om_custody_visible* functions. FORCE RLS is asserted wherever
--    the policy lands. Re-runnable: om_apply_custody_scope() returns what it applied and what it skipped.
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.om_apply_custody_scope() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  surface record;
  expr text;
  creator text;
  applied text[] := ARRAY[]::text[];
  skipped text[] := ARRAY[]::text[];
  roles text;
BEGIN
  -- Named roles only, never PUBLIC (9997): built from pg_roles because the sham_* spellings may not
  -- exist yet at this point of migration order on a fresh database (8853 rename keeps the OID).
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF roles IS NULL THEN
    RAISE EXCEPTION '999723: no application/owner role exists; refusing to apply the custody scope';
  END IF;
  FOR surface IN
    SELECT * FROM (VALUES
      -- surface, table, custody link kind
      ('registers',     'register_records',          'unit'),
      ('notifications', 'notifications',             'unit'),
      ('notifications', 'steering_notifications',    'unit'),
      ('notifications', 'notification_decisions',    'unit'),
      ('reports',       'pmo_report_runs',           'unit'),
      ('reports',       'pmo_status_reports',        'unit'),
      ('report_center', 'report_custom_definitions', 'unit'),
      ('report_center', 'report_custom_snapshots',   'unit'),
      ('report_center', 'report_run_cache',          'unit'),
      ('report_center', 'report_catalogue_entries',  'unit'),
      ('export',        'document_export_jobs',      'unit'),
      ('export',        'connect_ediscovery_exports','unit'),
      ('export',        'installation_audit_exports','unit'),
      ('rules',         'alert_rules',               'unit'),
      ('rules',         'alert_rule_fires',          'alert_rule'),
      ('rules',         'sla_rule_sets',             'unit'),
      ('rules',         'alert_rule_runs',           'unit_read'),
      ('rules',         'contractor_rules',          'unit'),
      ('rules',         'template_task_rules',       'unit'),
      ('rules',         'sla_rules',                 'unit'),
      ('rules',         'sla_rule_set_items',        'unit'),
      ('rules',         'phase_gate_rules',          'unit'),
      ('rules',         'scenario_task_rules',       'unit'),
      ('rules',         'register_definitions',      'unit'),
      ('rules',         'register_task_sources',     'unit'),
      ('dashboard',     'dashboard_share_links',     'unit'),
      ('qr',            'qr_labels',                 'unit'),
      ('qr',            'qr_scan_log',               'unit_read'),
      ('warehouse',     'warehouse_items',           'unit'),
      ('warehouse',     'warehouse_serials',         'unit'),
      ('warehouse',     'warehouse_site_qty',        'unit'),
      ('projects',      'projects',                  'unit'),
      ('projects',      'sites',                     'unit'),
      ('projects',      'task_instances',            'unit'),
      ('projects',      'work_calendars',            'unit'),
      ('connect',       'announcements',             'unit'),
      ('connect',       'comments',                  'unit'),
      ('connect',       'attachments',               'unit'),
      ('documents',     'document_files',            'unit'),
      ('documents',     'import_batches',            'unit'),
      ('reports',       'status_updates',            'unit'),
      ('automation',    'automation_flows',          'unit'),
      ('automation',    'automation_event_outbox',   'subject'),
      ('automation',    'automation_event_journal',  'subject'),
      ('automation',    'automation_flow_fires',     'unit'),
      ('search',        'search_index_entries',      'entity_text'),
      ('search',        'search_corpora',            'unit'),
      ('search',        'ai_semantic_chunks',        'source_text'),
      ('audit',         'audit_log',                 'entity_text'),
      ('audit',         'audit_field_changes',       'entity_text'),
      ('documents',     'company_documents',         'unit'),
      ('documents',     'document_record_snapshots', 'entity'),
      ('documents',     'document_texts',            'unit'),
      ('integrations',  'integration_links',         'unit'),
      ('integrations',  'integration_record_refs',   'record'),
      ('integrations',  'integration_deliveries',    'unit'),
      ('integrations',  'integration_outbox',        'subject'),
      ('integrations',  'intfw_connections',         'unit'),
      ('connect',       'connect_thread_contexts',   'unit'),
      ('connect',       'connect_meetings',          'unit'),
      ('connect',       'messages',                  'connect_thread'),
      ('ai_ask',        'ai_ask_sessions',           'unit'),
      ('ai_ask',        'ask_threads',               'unit'),
      ('ai_ask',        'ask_messages',              'ask_thread'),
      ('ai_ask',        'ai_cited_records',          'record'),
      ('ai_ask',        'ai_saved_answers',          'unit'),
      ('om',             'custody_transfers',            'unit'),
      ('om',             'handover_batches',             'unit'),
      ('om',             'handover_batch_items',         'unit'),
      ('om',             'handover_items',               'unit'),
      ('om',             'handover_dossiers',            'unit'),
      ('om',             'handover_dlp_alerts',          'unit_read'),
      ('om',             'handover_readiness',           'unit'),
      ('om',             'om_dispatches',                'unit'),
      ('om',             'om_hypercare_windows',         'unit'),
      ('om',             'om_noc_events',                'unit_read'),
      ('om',             'om_oncall_shifts',             'unit'),
      ('om',             'om_pm_plans',                  'unit'),
      ('om',             'om_pm_dues',                   'unit'),
      ('om',             'om_readiness_assessments',     'unit'),
      ('om',             'om_readiness_gates',           'unit'),
      ('om',             'om_runbooks',                  'unit'),
      ('om',             'om_sla_measurements',          'unit_read'),
      ('om',             'om_sla_pauses',                'unit'),
      ('om',             'om_technician_skills',         'unit'),
      ('om',             'om_tickets',                   'unit'),
      ('om',             'om_faults',                    'unit'),
      ('om',             'om_fault_events',              'unit_read'),
      ('om',             'om_cost_lines',                'unit'),
      ('om',             'om_fac_certificates',          'unit'),
      ('om',             'om_retention_releases',        'unit'),
      ('om',             'om_metric_snapshots',          'unit_read'),
      ('om',             'om_mobile_acks',               'unit_read'),
      ('om',             'om_platform_scope',            'unit'),
      ('om',             'om_shares',                    'unit'),
      ('om',             'om_site_lifecycle',            'unit'),
      ('om',             'om_site_lifecycle_events',     'unit_read'),
      ('om',             'om_field_checkins',            'unit_read'),
      ('om',             'om_workspace_events',          'unit_read'),
      ('om',             'om_workspace_lifecycle',       'unit'),
      ('warehouse',      'wh_boms',                      'unit'),
      ('warehouse',      'wh_bom_lines',                 'unit'),
      ('warehouse',      'warehouse_material_reconciliations','unit'),
      ('warehouse',      'warehouse_material_reconciliation_lines','unit'),
      ('warehouse',      'warehouse_spare_allocations',  'unit'),
      ('warehouse',      'warehouse_spare_transfers',    'unit')
    ) AS v(surface_name, tbl, link_kind)
  LOOP
    IF to_regclass('public.' || surface.tbl) IS NULL THEN
      skipped := skipped || (surface.tbl || ':missing');
      CONTINUE;
    END IF;

    IF surface.link_kind IN ('unit', 'unit_read') AND surface.tbl <> 'register_records' THEN
      EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS owning_unit text', surface.tbl);
      -- Backfill from the creator's department when the table names one; otherwise the row stays shared (NULL).
      SELECT a.attname INTO creator
        FROM pg_attribute a
       WHERE a.attrelid = ('public.' || surface.tbl)::regclass AND NOT a.attisdropped
         AND a.attname IN ('created_by', 'requested_by', 'owner_id', 'author_id')
       ORDER BY array_position(ARRAY['created_by', 'requested_by', 'owner_id', 'author_id'], a.attname)
       LIMIT 1;
      IF creator IS NOT NULL THEN
        EXECUTE format(
          'UPDATE public.%I t SET owning_unit = public.om_dimension_code(d.code)
             FROM public.users u JOIN public.departments d ON d.id = u.department_id
            WHERE u.id = t.%I AND t.owning_unit IS NULL', surface.tbl, creator);
      END IF;
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (owning_unit) WHERE owning_unit IS NOT NULL',
                     surface.tbl || '_owning_unit_idx', surface.tbl);
    END IF;

    expr := CASE surface.link_kind
      WHEN 'unit' THEN 'public.om_custody_visible(owning_unit)'
      WHEN 'unit_read' THEN 'public.om_custody_visible(owning_unit)'
      WHEN 'entity' THEN 'public.om_custody_visible_entity(entity_id)'
      WHEN 'source_text' THEN 'public.om_custody_visible_entity_text(source_id)'
      WHEN 'record' THEN 'public.om_custody_visible_entity_text(record_id::text)'
      WHEN 'entity_text' THEN 'public.om_custody_visible_entity_text(entity_id)'
      WHEN 'subject' THEN 'public.om_custody_visible_subject(subject)'
      WHEN 'connect_thread' THEN 'public.om_custody_visible_connect_thread(thread_id)'
      WHEN 'ask_thread' THEN 'public.om_custody_visible_ask_thread(thread_id)'
      WHEN 'alert_rule' THEN 'public.om_custody_visible_alert_rule(rule_id)'
    END;
    -- Link columns that a given installation may not have yet: skip rather than fail the whole application.
    IF surface.link_kind IN ('entity', 'source_text', 'record', 'entity_text', 'subject')
       AND NOT EXISTS (SELECT 1 FROM pg_attribute a
                        WHERE a.attrelid = ('public.' || surface.tbl)::regclass AND NOT a.attisdropped
                          AND a.attname = CASE surface.link_kind
                                            WHEN 'entity' THEN 'entity_id'
                                            WHEN 'source_text' THEN 'source_id'
                                            WHEN 'record' THEN 'record_id'
                                            WHEN 'entity_text' THEN 'entity_id'
                                            WHEN 'subject' THEN 'subject' END) THEN
      skipped := skipped || (surface.tbl || ':no_link_column');
      CONTINUE;
    END IF;

    -- A restrictive policy can only narrow. A surface table with no row security of its own (door-only
    -- audit/rules tables, reference config) is NEVER skipped: RLS is enabled and a permissive baseline
    -- scoped by the same custody expression is added (never an unconditional readable policy), so
    -- existing grants/doors keep working exactly as before while custody is off (the expression is
    -- then true) and every read/write narrows with the restrictive policy once custody is enforced.
    -- The baseline grants nothing by itself: table grants still decide who may reach the table at all.
    IF NOT EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                    WHERE n.nspname = 'public' AND c.relname = surface.tbl AND c.relrowsecurity) THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', surface.tbl);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public'
                       AND tablename = surface.tbl AND policyname = 'om_custody_baseline') THEN
        EXECUTE format('CREATE POLICY om_custody_baseline ON public.%I FOR ALL TO %s
                          USING (public.app_is_seeding() OR %s)
                          WITH CHECK (public.app_is_seeding() OR %s)', surface.tbl, roles, expr, expr);
      END IF;
    END IF;

    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', surface.tbl);
    -- No policy is dropped or weakened: the restrictive custody policy is created once, only when absent.
    IF EXISTS (SELECT 1 FROM pg_policy p WHERE p.polrelid = ('public.' || surface.tbl)::regclass
                AND p.polname = 'om_custody_scope') THEN
      applied := applied || surface.tbl;
      CONTINUE;
    END IF;
    IF surface.link_kind IN ('subject', 'entity_text', 'source_text', 'entity', 'alert_rule', 'unit_read') THEN
      -- Derived / system-written surfaces (audit, search and semantic indexes, snapshots, Outbox subjects,
      -- rule fires/runs, QR scans): custody narrows reads; recording another unit's event must never fail
      -- the business action that caused it.
      EXECUTE format(
        'CREATE POLICY om_custody_scope ON public.%I AS RESTRICTIVE FOR SELECT TO %s
           USING (public.app_is_seeding() OR %s)', surface.tbl, roles, expr);
    ELSE
      EXECUTE format(
        'CREATE POLICY om_custody_scope ON public.%I AS RESTRICTIVE FOR ALL TO %s
           USING (public.app_is_seeding() OR %s)
           WITH CHECK (public.app_is_seeding() OR %s)', surface.tbl, roles, expr, expr);
    END IF;
    applied := applied || surface.tbl;
  END LOOP;
  -- Alert-rule fires inherit the custody unit of their rule (they carry no creator of their own).
  IF to_regclass('public.alert_rule_fires') IS NOT NULL AND to_regclass('public.alert_rules') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.alert_rule_fires'::regclass
                   AND attname = 'owning_unit' AND NOT attisdropped)
     AND EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = 'public.alert_rules'::regclass
                   AND attname = 'owning_unit' AND NOT attisdropped) THEN
    UPDATE public.alert_rule_fires f SET owning_unit = r.owning_unit
      FROM public.alert_rules r WHERE r.id = f.rule_id AND f.owning_unit IS NULL AND r.owning_unit IS NOT NULL;
  END IF;
  RETURN jsonb_build_object('applied', to_jsonb(applied), 'skipped', to_jsonb(skipped));
END $$;

SELECT public.om_apply_custody_scope();
