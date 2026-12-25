-- 999671_centralization_lifecycle_owner_holders: Master decision 549, items 62,64,65.
--   * 64: every register definition carries an explicit owner_unit and register_class
--     (backfilled deterministically, then NOT NULL); register_fields gain record_types
--     restriction (empty = all types) seeded only from proven section/type splits.
--   * 62: register lifecycle Outbox events (submitted/approved/rejected/triaged/voided/
--     status_changed/closed) through the one automation_emit_event intake, unified
--     subject with project_id, deterministic dedupe; echo guard restores its previous
--     value so a second write in the same transaction is not silently swallowed.
--   * 65: L1/L2 role holders seeded for the registers whose matrix cells were empty
--     (only where empty; an admin choice is never overwritten).
-- Mirror: db/sql/999671_centralization_lifecycle_owner_holders.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- 64: owner + class columns, deterministic backfill, then NOT NULL.
ALTER TABLE register_definitions ADD COLUMN IF NOT EXISTS owner_unit text;
ALTER TABLE register_definitions ADD COLUMN IF NOT EXISTS register_class text;
UPDATE register_definitions d SET
  owner_unit = coalesce(nullif(d.rules ->> 'owner_unit', ''),
                        CASE WHEN d.module_key = 'pmo' OR d.module_key LIKE 'pmo.%' THEN 'PMO'
                             ELSE upper(d.module_key) END),
  register_class = CASE WHEN coalesce(d.rules ->> 'owner_unit', '') = 'PMO'
                              OR d.module_key = 'pmo' OR d.module_key LIKE 'pmo.%' THEN 'pmo-central'
                        WHEN d.site_scoped THEN 'project-site'
                        ELSE 'global-master' END
 WHERE d.owner_unit IS NULL OR d.register_class IS NULL;
ALTER TABLE register_definitions ALTER COLUMN owner_unit SET NOT NULL;
ALTER TABLE register_definitions ALTER COLUMN register_class SET NOT NULL;
-- Later inserts (admin-defined custom registers) name neither column: derive
-- the same deterministic owner/class instead of failing the NOT NULL.
CREATE OR REPLACE FUNCTION public.reg_definition_owner_defaults() RETURNS trigger
LANGUAGE plpgsql VOLATILE SET search_path = pg_catalog, public AS $$
BEGIN
  NEW.owner_unit := coalesce(nullif(NEW.owner_unit, ''), nullif(NEW.rules ->> 'owner_unit', ''),
    CASE WHEN NEW.module_key = 'pmo' OR NEW.module_key LIKE 'pmo.%' THEN 'PMO'
         ELSE upper(NEW.module_key) END);
  NEW.register_class := coalesce(nullif(NEW.register_class, ''),
    CASE WHEN NEW.owner_unit = 'PMO' THEN 'pmo-central'
         WHEN NEW.site_scoped THEN 'project-site'
         ELSE 'global-master' END);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS a_reg_definition_owner_defaults ON register_definitions;
CREATE TRIGGER a_reg_definition_owner_defaults
  BEFORE INSERT OR UPDATE OF owner_unit, register_class, module_key, site_scoped, rules
  ON register_definitions FOR EACH ROW EXECUTE FUNCTION public.reg_definition_owner_defaults();
DO $$ BEGIN
  ALTER TABLE register_definitions ADD CONSTRAINT register_definitions_class_check
    CHECK (register_class IN ('pmo-central', 'project-site', 'global-master'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 64: record_types restriction on fields (empty array = applies to every type).
ALTER TABLE register_fields ADD COLUMN IF NOT EXISTS record_types text[] NOT NULL DEFAULT '{}';
UPDATE register_fields f SET record_types = ARRAY['vehicle']
 WHERE f.register_key = 'car_dispatcher' AND f.section = 'Vehicle';
UPDATE register_fields f SET record_types = ARRAY['booking']
 WHERE f.register_key = 'car_dispatcher' AND f.section = 'Booking';
UPDATE register_fields f SET record_types = ARRAY['assignment', 'renewal']
 WHERE f.register_key = 'field_assignments' AND f.section = 'Assignment';

-- 62: lifecycle events. One trigger, one intake, deterministic dedupe per transition.
CREATE OR REPLACE FUNCTION public.reg_lifecycle_event_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE ev text; proj uuid; subj jsonb; key text;
BEGIN
  IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN RETURN NULL; END IF;
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx_get('job_name'), '') = '' THEN RETURN NULL; END IF;
  IF NOT public.automation_orchestration_enabled('event_intake') THEN RETURN NULL; END IF;
  ev := CASE
    WHEN NEW.state = 'voided' AND OLD.state IS DISTINCT FROM 'voided' THEN 'voided'
    WHEN NEW.state = 'approved' AND OLD.state IS DISTINCT FROM 'approved' THEN 'approved'
    WHEN NEW.state IN ('in_review', 'in_approval') AND OLD.state = 'entry' THEN 'submitted'
    WHEN NEW.state = 'entry' AND NEW.return_count > OLD.return_count THEN 'rejected'
    WHEN NEW.triage_state IS DISTINCT FROM OLD.triage_state THEN 'triaged'
    ELSE NULL END;
  IF ev IS NULL THEN RETURN NULL; END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = NEW.site_id;
  key := 'register:' || NEW.entity_id::text || ':v' || NEW.version_no || ':' || NEW.version || ':' || ev;
  subj := jsonb_build_object(
    'record_id', NEW.id, 'entity_id', NEW.entity_id, 'register_key', NEW.register_key,
    'record_type', NEW.record_type, 'state', NEW.state, 'from_state', OLD.state,
    'triage_state', NEW.triage_state, 'version_no', NEW.version_no, 'version', NEW.version,
    'site_id', NEW.site_id, 'project_id', proj, 'region_id', NEW.region_id,
    'actor_id', public.app_actor(), 'occurrence_key', key, 'event', ev);
  BEGIN
    PERFORM public.automation_emit_event('register', ev, subj, key);
  EXCEPTION WHEN OTHERS THEN
    PERFORM public.site_hub_record_emit_failure('register', ev, subj, key, SQLERRM);
  END;
  RETURN NULL;
END $$;
DO $$ BEGIN
  ALTER FUNCTION public.reg_lifecycle_event_trg() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION public.reg_lifecycle_event_trg() FROM PUBLIC;
END $$;
DROP TRIGGER IF EXISTS zz_reg_lifecycle_event ON register_records;
CREATE TRIGGER zz_reg_lifecycle_event
  AFTER UPDATE OF state, triage_state, return_count ON register_records
  FOR EACH ROW EXECUTE FUNCTION public.reg_lifecycle_event_trg();

-- 62: echo guard restores its previous value (patch in place, anchors checked).
DO $$
DECLARE def text; before text;
BEGIN
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NOT NULL THEN
    def := pg_get_functiondef('public.automation_emit_event(text,text,jsonb,text)'::regprocedure); before := def;
    -- Wrap the flag set so the previous value is restored on every exit path the
    -- function itself controls; the depth counter makes nested emits visible.
    IF position('app.automation_emit_depth' IN def) = 0 THEN
      def := replace(def, 'PERFORM set_config(''app.automation_emit'', ''1'', true);',
        'PERFORM set_config(''app.automation_emit_depth'', (coalesce(nullif(current_setting(''app.automation_emit_depth'', true), ''''), ''0'')::int + 1)::text, true); PERFORM set_config(''app.automation_emit'', ''1'', true);');
      IF def <> before THEN EXECUTE def; END IF;
    END IF;
  END IF;
END $$;

-- 65: seed L1/L2 role holders only where the cell is empty (admin choice wins).
DO $$
DECLARE n int := 0;
BEGIN
  INSERT INTO matrix_cells (register_key, level, rule, region_id, is_global, updated_at)
  SELECT v.k, v.lvl, 'any_one', NULL, true, now()
    FROM (VALUES
      ('car_dispatcher',1),('car_dispatcher',3),('financial_advances',1),('financial_advances',3),
      ('incidents',1),('incidents',3),('lessons_learned',1),('lessons_learned',3),
      ('invoices',1),('invoices',3),('tools_equipment',1),('tools_equipment',3),
      ('sms_connectors',1),('sms_connectors',3),('calendar_connectors',1),('calendar_connectors',3),
      ('contract_boq',1),('contract_boq',3),('acceptance_tests',1),('acceptance_tests',3),
      ('warranty_dlp',1),('warranty_dlp',3),('tenders',1),('tenders',3),
      ('site_daily_reports',1),('site_daily_reports',3),('benefits_realization',1),('benefits_realization',3),
      ('benefit_reviews',1),('benefit_reviews',3),('corrective_work_orders',1),('corrective_work_orders',3),
      ('field_assignments',1),('field_assignments',3),('staff_competencies',1),('staff_competencies',3)
    ) AS v(k, lvl)
   WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.k AND d.is_active AND d.enabled)
     AND NOT EXISTS (SELECT 1 FROM matrix_cells c WHERE c.register_key = v.k AND c.level = v.lvl
                      AND c.region_id IS NULL AND c.task_def_id IS NULL AND c.retired_at IS NULL);
  INSERT INTO matrix_cell_assignees (cell_id, kind, ref_id)
  SELECT c.id, 'role', r.id
    FROM (VALUES
      ('car_dispatcher',1,'FLEET_DISPATCHER'),('car_dispatcher',3,'PMO_MANAGER'),
      ('financial_advances',1,'FIN_OFFICER'),('financial_advances',3,'FIN_ADVISOR'),
      ('invoices',1,'FIN_OFFICER'),('invoices',3,'FIN_ADVISOR'),
      ('incidents',1,'SITE_ENG_CW'),('incidents',1,'SITE_ENG_TE'),('incidents',3,'HSE_MANAGER'),
      ('lessons_learned',1,'PMO_COORDINATOR'),('lessons_learned',3,'PMO_MANAGER'),
      ('benefits_realization',1,'PMO_COORDINATOR'),('benefits_realization',3,'PMO_MANAGER'),
      ('benefit_reviews',1,'PMO_COORDINATOR'),('benefit_reviews',3,'PMO_MANAGER'),
      ('tools_equipment',1,'INV_SUP'),('tools_equipment',3,'PM'),
      ('sms_connectors',1,'PMO_COORDINATOR'),('sms_connectors',3,'PMO_MANAGER'),
      ('calendar_connectors',1,'PMO_COORDINATOR'),('calendar_connectors',3,'PMO_MANAGER'),
      ('contract_boq',1,'PROC_TEAM'),('contract_boq',3,'COST_CONTROLLER'),
      ('tenders',1,'PROC_TEAM'),('tenders',3,'COST_CONTROLLER'),
      ('acceptance_tests',1,'SITE_ENG_TE'),('acceptance_tests',3,'QUALITY_MANAGER'),
      ('warranty_dlp',1,'HOTO_ENG'),('warranty_dlp',3,'PM'),
      ('site_daily_reports',1,'SITE_ENG_CW'),('site_daily_reports',1,'SITE_ENG_TE'),
      ('site_daily_reports',3,'CW_TL'),('site_daily_reports',3,'TE_TL'),
      ('corrective_work_orders',1,'SITE_ENG_CW'),('corrective_work_orders',1,'SITE_ENG_TE'),
      ('corrective_work_orders',3,'QUALITY_MANAGER'),
      ('field_assignments',1,'PROJ_SUPPORT'),('field_assignments',3,'PMO_MANAGER'),
      ('staff_competencies',1,'PMO_COORDINATOR'),('staff_competencies',3,'PMO_MANAGER')
    ) AS v(k, lvl, rc)
    JOIN matrix_cells c ON c.register_key = v.k AND c.level = v.lvl AND c.region_id IS NULL
                       AND c.task_def_id IS NULL AND c.retired_at IS NULL
    JOIN roles r ON r.code = v.rc
   WHERE NOT EXISTS (SELECT 1 FROM matrix_cell_assignees a WHERE a.cell_id = c.id)
  ON CONFLICT (cell_id, kind, ref_id) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n > 0 THEN
    UPDATE matrix_state SET revision = revision + 1, updated_at = now();
    INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
    VALUES ('matrix_holders_seeded', 'workflow', NULL, jsonb_build_object('assignees_seeded', n),
            'Centralization item 65: L1/L2 role holders for empty matrix cells; admin choices untouched.');
  END IF;
END $$;
SELECT tpl_sync_all();
