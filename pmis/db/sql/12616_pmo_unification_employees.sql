-- PMO register unification (Master decision 397, item(s) 22): staff registry, users and roles stays ONE central register,
-- owned by PMO, read from two perspectives (PMO sees all it is allowed; a project sees only its own
-- records, filtered server- and database-side by project scope). No second register, no per-project copy.
-- Every record carries the mandatory linkage: project + plan item + unified request + responsible + due date
-- (site, state and audit trail already ride the existing tables). Additive only.
-- Mirror: pmis/db/sql/12616_pmo_unification_employees.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);


-- PMO staff carry an explicit PMO team instead of 'none' (decision 397): the one staff register is
-- owned by PMO; a project sees only its assigned people, PMO sees all it is allowed.
DO $$
BEGIN
  IF to_regclass('public.staff_registry') IS NOT NULL THEN
    ALTER TABLE public.staff_registry DROP CONSTRAINT IF EXISTS staff_registry_team_check;
    ALTER TABLE public.staff_registry ADD CONSTRAINT staff_registry_team_check
      CHECK (team IN ('cw', 'te', 'both', 'none', 'pmo'));
    ALTER TABLE public.staff_registry
      ADD COLUMN IF NOT EXISTS project_ref text,
      ADD COLUMN IF NOT EXISTS plan_item_ref text,
      ADD COLUMN IF NOT EXISTS pmo_request_ref text,
      ADD COLUMN IF NOT EXISTS responsible_ref text,
      ADD COLUMN IF NOT EXISTS due_date date;
    CREATE INDEX IF NOT EXISTS staff_registry_pmo_project_ref_idx ON public.staff_registry (project_ref);
    COMMENT ON TABLE public.staff_registry IS 'PMO register unification (decision 397): one central PMO-owned staff register, two perspectives (PMO all allowed, project only its assigned people, filtered server- and database-side); PMO team explicit instead of none; mandatory project/plan/request/responsible/due linkage; no per-project copy.';
  END IF;
END $$;
-- The save door must accept the PMO team too: people_save_staff (0141) still lists only cw/te/both/none,
-- so a PATCH with team='pmo' would pass the API and the check constraint yet be refused by the door.
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.people_save_staff(text,jsonb,text,integer)') IS NOT NULL THEN
    def := pg_get_functiondef('public.people_save_staff(text,jsonb,text,integer)'::regprocedure);
    IF position('''pmo''' IN def) = 0 THEN
      IF position('NOT IN (''cw'', ''te'', ''both'', ''none'')' IN def) = 0 THEN
        RAISE EXCEPTION 'people_save_staff() has no team list to patch';
      END IF;
      def := replace(def, 'NOT IN (''cw'', ''te'', ''both'', ''none'')', 'NOT IN (''cw'', ''te'', ''both'', ''none'', ''pmo'')');
      def := replace(def, 'One of cw, te, both, none.', 'One of cw, te, both, none, pmo.');
      EXECUTE def;
    END IF;
  END IF;
END $$;
-- Mandatory linkage, enforced (not just carried): the five linkage fields are all-or-nothing.
-- A staff row is either unlinked (all five NULL: a central-register person with no PMO assignment yet)
-- or fully linked (project + plan item + unified request + responsible + due date, none blank).
-- Partial linkage is refused by the database on every write path, including direct table writes.
DO $$
BEGIN
  IF to_regclass('public.staff_registry') IS NOT NULL THEN
    ALTER TABLE public.staff_registry DROP CONSTRAINT IF EXISTS staff_registry_pmo_linkage_check;
    ALTER TABLE public.staff_registry ADD CONSTRAINT staff_registry_pmo_linkage_check CHECK (
      (project_ref IS NULL AND plan_item_ref IS NULL AND pmo_request_ref IS NULL
        AND responsible_ref IS NULL AND due_date IS NULL)
      OR
      (char_length(btrim(project_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(plan_item_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(pmo_request_ref)) BETWEEN 1 AND 200
        AND char_length(btrim(responsible_ref)) BETWEEN 1 AND 200
        AND due_date IS NOT NULL)
    );
    CREATE INDEX IF NOT EXISTS staff_registry_pmo_plan_item_ref_idx ON public.staff_registry (plan_item_ref);
    CREATE INDEX IF NOT EXISTS staff_registry_pmo_request_ref_idx ON public.staff_registry (pmo_request_ref);
    CREATE INDEX IF NOT EXISTS staff_registry_pmo_responsible_ref_idx ON public.staff_registry (responsible_ref);
  END IF;
END $$;
-- The save door must carry the linkage too, with the same all-or-nothing rule and a field error
-- (not a raw constraint failure): PATCH accepts the five fields together, or clears all five.
DO $$
DECLARE def text;
BEGIN
  IF to_regprocedure('public.people_save_staff(text,jsonb,text,integer)') IS NOT NULL THEN
    def := pg_get_functiondef('public.people_save_staff(text,jsonb,text,integer)'::regprocedure);
    IF position('project_ref' IN def) = 0 THEN
      IF position('unknown_field' IN def) = 0
         OR position('notes = n.notes, hidden_fields = n.hidden_fields,' IN def) = 0
         OR position('IF jsonb_array_length(errs) > 0 THEN' IN def) = 0 THEN
        RAISE EXCEPTION 'people_save_staff() has no linkage patch point';
      END IF;
      def := replace(def, '      ELSE
        errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/'' || left(k, 60), ''code'', ''unknown_field''',
        '      WHEN ''project_ref'', ''plan_item_ref'', ''pmo_request_ref'', ''responsible_ref'' THEN
        IF jsonb_typeof(v) = ''null'' THEN
          IF k = ''project_ref'' THEN n.project_ref := NULL;
          ELSIF k = ''plan_item_ref'' THEN n.plan_item_ref := NULL;
          ELSIF k = ''pmo_request_ref'' THEN n.pmo_request_ref := NULL;
          ELSE n.responsible_ref := NULL; END IF;
        ELSIF jsonb_typeof(v) <> ''string'' OR char_length(btrim(v #>> ''{}'')) NOT BETWEEN 1 AND 200 THEN
          errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/'' || k, ''code'', ''invalid'', ''message'', ''A linkage reference of 1 to 200 characters, or null.'')); 
        ELSIF k = ''project_ref'' THEN n.project_ref := btrim(v #>> ''{}'');
        ELSIF k = ''plan_item_ref'' THEN n.plan_item_ref := btrim(v #>> ''{}'');
        ELSIF k = ''pmo_request_ref'' THEN n.pmo_request_ref := btrim(v #>> ''{}'');
        ELSE n.responsible_ref := btrim(v #>> ''{}''); END IF;
      WHEN ''due_date'' THEN
        IF jsonb_typeof(v) = ''null'' THEN n.due_date := NULL;
        ELSIF jsonb_typeof(v) <> ''string'' OR (v #>> ''{}'') !~ ''^[0-9]{4}-[0-9]{2}-[0-9]{2}$'' THEN
          errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/due_date'', ''code'', ''invalid'', ''message'', ''A due date as YYYY-MM-DD, or null.''));
        ELSE
          BEGIN n.due_date := (v #>> ''{}'')::date;
          EXCEPTION WHEN others THEN
            errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/due_date'', ''code'', ''invalid'', ''message'', ''A real due date as YYYY-MM-DD, or null.''));
          END;
        END IF;
      ELSE
        errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/'' || left(k, 60), ''code'', ''unknown_field''');
      def := replace(def, '  IF jsonb_array_length(errs) > 0 THEN',
        '  IF (n.project_ref IS NULL) <> (n.plan_item_ref IS NULL)
     OR (n.project_ref IS NULL) <> (n.pmo_request_ref IS NULL)
     OR (n.project_ref IS NULL) <> (n.responsible_ref IS NULL)
     OR (n.project_ref IS NULL) <> (n.due_date IS NULL) THEN
    errs := errs || jsonb_build_array(jsonb_build_object(''path'', ''/project_ref'', ''code'', ''required'', ''message'', ''PMO linkage is mandatory as a whole: project, plan item, unified request, responsible and due date together, or none.''));
  END IF;
  IF jsonb_array_length(errs) > 0 THEN');
      def := replace(def, 'notes = n.notes, hidden_fields = n.hidden_fields,',
        'notes = n.notes, hidden_fields = n.hidden_fields, project_ref = n.project_ref, plan_item_ref = n.plan_item_ref, pmo_request_ref = n.pmo_request_ref, responsible_ref = n.responsible_ref, due_date = n.due_date,');
      def := replace(def, '(n.name_en, n.name_ar, n.email, n.phone, n.position, n.team, n.main_role, n.region, n.notes, n.hidden_fields)',
        '(n.name_en, n.name_ar, n.email, n.phone, n.position, n.team, n.main_role, n.region, n.notes, n.hidden_fields, n.project_ref, n.plan_item_ref, n.pmo_request_ref, n.responsible_ref, n.due_date)');
      def := replace(def, '(s.name_en, s.name_ar, s.email, s.phone, s.position, s.team, s.main_role, s.region, s.notes, s.hidden_fields)',
        '(s.name_en, s.name_ar, s.email, s.phone, s.position, s.team, s.main_role, s.region, s.notes, s.hidden_fields, s.project_ref, s.plan_item_ref, s.pmo_request_ref, s.responsible_ref, s.due_date)');
      EXECUTE def;
    END IF;
  END IF;
END $$;
