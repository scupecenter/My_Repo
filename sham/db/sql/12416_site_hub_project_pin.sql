-- 12416_site_hub_project_pin (contract 0.15.12416): the storage door for the Site Hub definition
-- pinned into a PLC project copy at approval (#1156). Slice 1 defines the lists in Settings >
-- Registers alone (ui.features section site_hub, key names, migration 12414) and the preview
-- freezes them in memory; this migration stores that pin so a pinned project keeps reading its
-- own lists after a newer definition is published. One row per project: the standing approved
-- pin. A re-approval on a newer definition version replaces it (row_version grows, the audit
-- row keeps before and after); publishing alone never touches it.
--
-- No parallel engine and no second definition store: the live definition stays ui.features
-- site_hub names, read server-side through ui_features_json() inside the approval door and
-- compared with the pin the API computed, so a forged or stale definition cannot be stored.
-- A list stage_code must name a stage of the approved copy (p_stage_codes), checked again here.
--
-- Lexicographic replay: 12416 sorts before 2640 (projects), 279 (ui_features_json) and 9643
-- (pmo_can_view_project), so the project foreign key is bound only when projects already
-- exists, the doors bind those functions at call time, and the data-reset classification is a
-- tolerant in-place patch (the 12083 pattern). On an already-built database every guard is a
-- no-op and the key, classification and doors are all in place.
-- Mirror: db/sql/12416_site_hub_project_pin.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS public.plc_project_site_hub_pins (
  project_id         uuid PRIMARY KEY,
  template_code      text NOT NULL CHECK (char_length(btrim(template_code)) BETWEEN 1 AND 100),
  lifecycle_version  integer NOT NULL CHECK (lifecycle_version >= 1),
  copy_fingerprint   text NOT NULL CHECK (copy_fingerprint ~ '^[0-9a-f]{64}$'),
  stage_codes        text[] NOT NULL CHECK (cardinality(stage_codes) BETWEEN 1 AND 64),
  -- ui.features version the lists came from; 0 is the seeded definition never saved by an admin.
  definition_version integer NOT NULL CHECK (definition_version >= 0),
  lists              jsonb NOT NULL CHECK (jsonb_typeof(lists) = 'array'
                       AND jsonb_array_length(lists) BETWEEN 1 AND 64),
  pin_fingerprint    text NOT NULL CHECK (pin_fingerprint ~ '^[0-9a-f]{64}$'),
  approved_by        uuid NOT NULL,
  approved_at        timestamptz NOT NULL DEFAULT now(),
  row_version        integer NOT NULL DEFAULT 1 CHECK (row_version >= 1),
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz NOT NULL DEFAULT now()
);

-- The project key, bound when the one projects table (2640/9643) is already there. On a fresh
-- lexicographic replay it is not yet, and the approval door refuses an unknown project at call
-- time instead; no second project model is created here either way.
DO $$ BEGIN
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conname = 'plc_project_site_hub_pins_project_id_fkey') THEN
    ALTER TABLE public.plc_project_site_hub_pins
      ADD CONSTRAINT plc_project_site_hub_pins_project_id_fkey
      FOREIGN KEY (project_id) REFERENCES public.projects (id) ON DELETE CASCADE;
  END IF;
  IF to_regclass('public.users') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM pg_constraint
                     WHERE conname = 'plc_project_site_hub_pins_approved_by_fkey') THEN
    ALTER TABLE public.plc_project_site_hub_pins
      ADD CONSTRAINT plc_project_site_hub_pins_approved_by_fkey
      FOREIGN KEY (approved_by) REFERENCES public.users (id) ON DELETE RESTRICT;
  END IF;
END $$;

-- Row security and grants, the 12083 pattern: the application roles hold nothing on the table,
-- every read and write goes through the two definer doors below, the reset role may read and
-- update for the coverage check, and seeding keeps its one policy.
DO $$ DECLARE app_roles text; BEGIN
  ALTER TABLE public.plc_project_site_hub_pins ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.plc_project_site_hub_pins FORCE ROW LEVEL SECURITY;
  DROP POLICY IF EXISTS plc_project_site_hub_pins_definer_read ON public.plc_project_site_hub_pins;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    CREATE POLICY plc_project_site_hub_pins_definer_read ON public.plc_project_site_hub_pins
      FOR SELECT TO pmis_definer, pmis_reset_owner USING (true);
    GRANT SELECT, UPDATE ON public.plc_project_site_hub_pins TO pmis_reset_owner;
  ELSE
    CREATE POLICY plc_project_site_hub_pins_definer_read ON public.plc_project_site_hub_pins
      FOR SELECT TO pmis_definer USING (true);
  END IF;
  DROP POLICY IF EXISTS rls_seed_write ON public.plc_project_site_hub_pins;
  SELECT string_agg(quote_ident(rolname), ', ' ORDER BY ord) INTO app_roles
    FROM unnest(ARRAY['sham_app', 'pmis_app', 'sham_migrator', 'pmis_migrator',
                      'sham_reset_owner', 'pmis_reset_owner', 'sham_definer', 'pmis_definer',
                      'sham_identity_owner', 'pmis_identity_owner']) WITH ORDINALITY AS want(rolname, ord)
   WHERE EXISTS (SELECT 1 FROM pg_roles WHERE pg_roles.rolname = want.rolname);
  IF app_roles IS NOT NULL THEN
    EXECUTE format('CREATE POLICY rls_seed_write ON public.plc_project_site_hub_pins FOR ALL TO %s USING (app_is_seeding()) WITH CHECK (app_is_seeding())', app_roles);
  END IF;
  REVOKE ALL ON public.plc_project_site_hub_pins FROM PUBLIC;
  SELECT string_agg(rolname, ', ') INTO app_roles
    FROM pg_roles WHERE rolname IN ('sham_app', 'pmis_app');
  IF app_roles IS NOT NULL THEN
    EXECUTE format('REVOKE ALL ON public.plc_project_site_hub_pins FROM %s', app_roles);
  END IF;
  GRANT SELECT, INSERT, UPDATE, DELETE ON public.plc_project_site_hub_pins TO pmis_definer;
  ALTER TABLE public.plc_project_site_hub_pins OWNER TO pmis_definer;
END $$;

-- Data-reset classification (0152): a pin is project data, deleted with the project data like
-- the plc22 packages, never kept as configuration. Tolerant idempotent patch (12083 pattern):
-- on a fresh lexicographic replay data_reset_plan() does not exist yet and this is a no-op.
DO $$ DECLARE def text; BEGIN
  BEGIN def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  EXCEPTION WHEN OTHERS THEN RETURN; END;
  IF position('''plc_project_site_hub_pins''' IN def) = 0
     AND position('''alert_rule_fires''' IN def) > 0 THEN
    def := replace(def, '''alert_rule_fires''',
                   '''alert_rule_fires'', ''plc_project_site_hub_pins''');
  END IF;
  EXECUTE def;
END $$;

-- The standing pin of one project as the API sends it, or NULL when the project has none or
-- the caller may not view the project (no oracle for a project outside the caller's scope).
CREATE OR REPLACE FUNCTION public.plc_site_hub_pin_json(p_project uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.plc_project_site_hub_pins%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'site hub pin: no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF p_project IS NULL THEN RETURN NULL; END IF;
  -- pmo_can_view_project (9643) binds at call time; before it exists only a System Admin reads.
  IF to_regprocedure('public.pmo_can_view_project(uuid,uuid)') IS NOT NULL THEN
    IF NOT public.pmo_can_view_project(public.app_actor(), p_project) THEN RETURN NULL; END IF;
  ELSIF NOT public.app_actor_is_system_admin() THEN
    RETURN NULL;
  END IF;
  SELECT * INTO r FROM public.plc_project_site_hub_pins WHERE project_id = p_project;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object(
    'project_id', r.project_id,
    'template_code', r.template_code,
    'lifecycle_version', r.lifecycle_version,
    'copy_fingerprint', r.copy_fingerprint,
    'stage_codes', to_jsonb(r.stage_codes),
    'site_hub_pin', jsonb_build_object(
      'definition_version', r.definition_version,
      'lists', r.lists,
      'fingerprint', r.pin_fingerprint),
    'approved_by', r.approved_by,
    'approved_at', r.approved_at,
    'row_version', r.row_version);
END $$;

-- Approval: store the pin of the approved PLC project copy. The definition is read here, on
-- the server, from the live ui.features site_hub names and must equal the pin the API froze
-- at submit (same version, same lists); a definition published in between refuses the store
-- so the approver re-previews instead of pinning a definition nobody saw. Every list
-- stage_code must be a stage of this copy. The caller never supplies the approver: it is the
-- signed-in actor, and admin.settings edit is checked again here, as every PMO write door.
CREATE OR REPLACE FUNCTION public.plc_site_hub_pin_approve(
  p_project uuid, p_template_code text, p_lifecycle_version integer,
  p_copy_fingerprint text, p_stage_codes text[],
  p_definition_version integer, p_lists jsonb, p_pin_fingerprint text,
  p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  live jsonb; live_names jsonb; live_version integer;
  e jsonb; before jsonb; after jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'site hub pin: no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  IF NOT public.app_actor_is_admin('admin.settings', 'edit') THEN
    RAISE EXCEPTION 'site hub pin: admin.settings edit only' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_project IS NULL OR coalesce(btrim(p_template_code), '') = ''
     OR coalesce(p_lifecycle_version, 0) < 1
     OR coalesce(p_copy_fingerprint, '') !~ '^[0-9a-f]{64}$'
     OR coalesce(cardinality(p_stage_codes), 0) NOT BETWEEN 1 AND 64
     OR coalesce(p_definition_version, -1) < 0
     OR jsonb_typeof(p_lists) IS DISTINCT FROM 'array'
     OR jsonb_array_length(p_lists) NOT BETWEEN 1 AND 64
     OR coalesce(p_pin_fingerprint, '') !~ '^[0-9a-f]{64}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/site_hub_pin', 'invalid', 'The approved copy and its Site Hub pin are complete.')));
  END IF;
  IF to_regclass('public.projects') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.projects WHERE id = p_project) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/project_id', 'invalid', 'The project exists.')));
  END IF;
  -- The current definition, read server-side; the stored pin is exactly this, never the caller's.
  live := public.ui_features_json();
  live_version := coalesce((live ->> 'version')::integer, 0);
  live_names := live -> 'sections' -> 'site_hub' -> 'names';
  IF jsonb_typeof(live_names) IS DISTINCT FROM 'array' OR jsonb_array_length(live_names) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/sections/site_hub/names', 'invalid', 'The Site Hub definition is defined.')));
  END IF;
  IF live_version <> p_definition_version OR live_names <> p_lists THEN
    PERFORM public.wf_err('precondition_failed', jsonb_build_object('errors',
      public.reg_err_item('/site_hub_pin', 'stale_definition',
        'The Site Hub definition changed since the preview; preview again and approve the current definition.')));
  END IF;
  FOR e IN SELECT value FROM jsonb_array_elements(p_lists) LOOP
    IF jsonb_typeof(e) <> 'object' OR coalesce(e ->> 'key', '') = ''
       OR coalesce(e ->> 'en', '') = '' OR coalesce(e ->> 'ar', '') = '' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/site_hub_pin/lists', 'invalid', 'Every Site Hub list carries key, en and ar.')));
    END IF;
    IF e ? 'stage_code' AND NOT (e ->> 'stage_code' = ANY (p_stage_codes)) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        public.reg_err_item('/site_hub_pin/lists', 'invalid',
          'Site Hub list ' || (e ->> 'key') || ' stage ' || (e ->> 'stage_code')
          || ' is not a stage of this project copy.')));
    END IF;
  END LOOP;
  -- Read directly, not through the view door: an admin.settings approver need not be a
  -- portfolio member, and the audit row and the answer still carry before and after.
  before := (SELECT jsonb_build_object(
      'project_id', pin.project_id, 'template_code', pin.template_code,
      'lifecycle_version', pin.lifecycle_version, 'copy_fingerprint', pin.copy_fingerprint,
      'stage_codes', to_jsonb(pin.stage_codes),
      'site_hub_pin', jsonb_build_object('definition_version', pin.definition_version,
        'lists', pin.lists, 'fingerprint', pin.pin_fingerprint),
      'approved_by', pin.approved_by, 'approved_at', pin.approved_at,
      'row_version', pin.row_version)
    FROM public.plc_project_site_hub_pins pin WHERE pin.project_id = p_project);
  INSERT INTO public.plc_project_site_hub_pins AS pin (
    project_id, template_code, lifecycle_version, copy_fingerprint, stage_codes,
    definition_version, lists, pin_fingerprint, approved_by, approved_at)
  VALUES (p_project, btrim(p_template_code), p_lifecycle_version, p_copy_fingerprint,
          p_stage_codes, live_version, live_names, p_pin_fingerprint, actor, clock_timestamp())
  ON CONFLICT (project_id) DO UPDATE SET
    template_code = EXCLUDED.template_code,
    lifecycle_version = EXCLUDED.lifecycle_version,
    copy_fingerprint = EXCLUDED.copy_fingerprint,
    stage_codes = EXCLUDED.stage_codes,
    definition_version = EXCLUDED.definition_version,
    lists = EXCLUDED.lists,
    pin_fingerprint = EXCLUDED.pin_fingerprint,
    approved_by = EXCLUDED.approved_by,
    approved_at = EXCLUDED.approved_at,
    row_version = pin.row_version + 1,
    updated_at = clock_timestamp();
  after := (SELECT jsonb_build_object(
      'project_id', pin.project_id, 'template_code', pin.template_code,
      'lifecycle_version', pin.lifecycle_version, 'copy_fingerprint', pin.copy_fingerprint,
      'stage_codes', to_jsonb(pin.stage_codes),
      'site_hub_pin', jsonb_build_object('definition_version', pin.definition_version,
        'lists', pin.lists, 'fingerprint', pin.pin_fingerprint),
      'approved_by', pin.approved_by, 'approved_at', pin.approved_at,
      'row_version', pin.row_version)
    FROM public.plc_project_site_hub_pins pin WHERE pin.project_id = p_project);
  PERFORM public.log_audit_write('plc_site_hub_pin_approved', 'project', p_project::text,
    before, after, btrim(p_reason));
  RETURN after;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
SELECT 'site_hub_project_pin_applied', 'workflow', NULL,
        jsonb_build_object('table', 'plc_project_site_hub_pins',
                           'doors', jsonb_build_array('plc_site_hub_pin_approve', 'plc_site_hub_pin_json')),
        'Site Hub definition pinned per PLC project at approval, stored server-side from the live definition (migration 12416, contract 0.15.12416).'
WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE action = 'site_hub_project_pin_applied');

DO $$ DECLARE f text; BEGIN
  FOREACH f IN ARRAY ARRAY[
    'plc_site_hub_pin_json(uuid)',
    'plc_site_hub_pin_approve(uuid,text,integer,text,text[],integer,jsonb,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_app', f);
    END IF;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_app', f);
    END IF;
  END LOOP;
END $$;
