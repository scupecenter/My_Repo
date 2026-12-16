-- 10870 (contract 0.15.10870): Client Setup onboarding -- migration/import of the starting data of a new client
-- (sites, users, companies, document types) and the commercial checklist from sale to operation.
-- Additive: two settings, three tables, and the client_setup_* doors. No existing table, column, permission or stored row changes.
--
-- WHAT. Settings > Client Setup (the first settings tab) gains two admin-only sections. Migration/import takes a
-- CSV, TSV, JSON or XLSX file, maps its columns to one entity, previews every row (create / update / skip / error)
-- writing staging rows only, then applies row by row: each row runs in its own savepoint, so one bad row is recorded
-- as an error and never corrupts the others. An applied run can be undone: created rows are deactivated (never
-- deleted) and updated rows are restored from the snapshot taken before the update. The commercial checklist holds
-- the sale-to-operation steps with status, owner, due date, evidence link and notes; the default steps are seeded
-- here, custom steps can be added, and a live verify state is computed from the current data where that is possible.
-- OFF BY DEFAULT. Both settings seed with enabled=false; nothing can be previewed, applied or ticked until an admin
-- turns a section on. The settings change only through the admin_set_client_setup_* doors (reason, version, audit),
-- like imports.duplicate_rows (0432), and the keys are guarded by trigger.
-- DOORS ONLY. The three tables have row-level security enabled and no policy: the application role reads and writes
-- them only through the SECURITY DEFINER functions below (owner pmis_definer, PUBLIC revoked, pmis_app granted).
-- Every write is audited with log_audit_write. Imported users are created pending assignment with no credential.
-- NOTIFY. Through the central notifications unit (notify_emit, kinds registered in notif_catalogue): with
-- notify_on_complete on, applying a run tells every System Admin it finished, with its counts; with the checklist
-- on and notify_overdue on, the daily job tells each overdue step's owner (or every System Admin when unowned),
-- at most once per person, step and due date per day. Both off by default.

INSERT INTO settings (key, value, description, updated_at)
VALUES ('client.migration_import',
        '{"enabled": false, "allowed_entities": ["sites", "users", "companies", "document_types"], "max_rows": 5000, "max_file_mb": 10, "duplicate_policy": "skip", "allow_update_existing": false, "require_reason": true, "allow_undo": true, "default_region_code": null, "notify_on_complete": false}'::jsonb,
        '10870: Client Setup migration/import of starting data (sites, users, companies, document types) from CSV, TSV, JSON or XLSX. Off by default.', now()),
       ('client.commercial_checklist',
        '{"enabled": false, "require_owner": false, "require_evidence": false, "notify_overdue": false, "overdue_grace_days": 0, "allow_custom_steps": true}'::jsonb,
        '10870: Client Setup commercial checklist from sale to operation (status, owner, due date, evidence). Off by default.', now())
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS public.client_import_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  entity text NOT NULL CHECK (entity IN ('sites', 'users', 'companies', 'document_types')),
  source_name text NOT NULL DEFAULT '',
  file_name text NOT NULL DEFAULT '',
  format text NOT NULL CHECK (format IN ('csv', 'tsv', 'json', 'xlsx')),
  status text NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed', 'applied', 'undone')),
  mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  counts jsonb NOT NULL DEFAULT '{}'::jsonb,
  reason text,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  applied_by uuid,
  applied_at timestamptz,
  undone_by uuid,
  undone_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.client_import_rows (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id uuid NOT NULL REFERENCES public.client_import_runs (id) ON DELETE CASCADE,
  row_no integer NOT NULL,
  source_key text,
  action text NOT NULL CHECK (action IN ('create', 'update', 'skip', 'error')),
  status text NOT NULL DEFAULT 'previewed' CHECK (status IN ('previewed', 'applied', 'skipped', 'error', 'undone')),
  mapped jsonb NOT NULL DEFAULT '{}'::jsonb,
  raw jsonb NOT NULL DEFAULT '{}'::jsonb,
  errors jsonb NOT NULL DEFAULT '[]'::jsonb,
  target_id uuid,
  before jsonb,
  UNIQUE (run_id, row_no)
);
CREATE INDEX IF NOT EXISTS client_import_rows_run_idx ON public.client_import_rows (run_id, row_no);

CREATE TABLE IF NOT EXISTS public.commercial_checklist_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  step_key text NOT NULL UNIQUE,
  title_en text NOT NULL,
  title_ar text NOT NULL DEFAULT '',
  description_en text NOT NULL DEFAULT '',
  description_ar text NOT NULL DEFAULT '',
  link text NOT NULL DEFAULT '',
  sort_order integer NOT NULL DEFAULT 0,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'done', 'blocked', 'not_applicable')),
  owner_id uuid REFERENCES public.users (id) ON DELETE SET NULL,
  due_date date,
  completed_at timestamptz,
  completed_by uuid,
  evidence_link text,
  notes text,
  is_default boolean NOT NULL DEFAULT false,
  version integer NOT NULL DEFAULT 1,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- The definer owns the tables, so its doors pass row-level security while every other role is refused (no policy).
ALTER TABLE public.client_import_runs OWNER TO pmis_definer;
ALTER TABLE public.client_import_rows OWNER TO pmis_definer;
ALTER TABLE public.commercial_checklist_items OWNER TO pmis_definer;
ALTER TABLE public.client_import_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.client_import_rows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.commercial_checklist_items ENABLE ROW LEVEL SECURITY;
-- No policy on purpose: only the SECURITY DEFINER doors below (owner pmis_definer) reach these tables.

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_import_runs, public.client_import_rows, public.commercial_checklist_items TO pmis_definer;
GRANT SELECT, INSERT, UPDATE ON public.sites, public.users, public.external_parties, public.document_types TO pmis_definer;
GRANT SELECT ON public.regions, public.workflow_definitions, public.user_role_assignments TO pmis_definer;

-- ---------------------------------------------------------------- settings

CREATE OR REPLACE FUNCTION client_setup_mig_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'client.migration_import';
  RETURN '{"enabled": false, "allowed_entities": ["sites", "users", "companies", "document_types"], "max_rows": 5000, "max_file_mb": 10, "duplicate_policy": "skip", "allow_update_existing": false, "require_reason": true, "allow_undo": true, "default_region_code": null, "notify_on_complete": false}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION client_setup_chk_cfg() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'client.commercial_checklist';
  RETURN '{"enabled": false, "require_owner": false, "require_evidence": false, "notify_overdue": false, "overdue_grace_days": 0, "allow_custom_steps": true}'::jsonb
         || coalesce(v, '{}'::jsonb);
END $$;

CREATE OR REPLACE FUNCTION client_setup_settings_json(p_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; cfg jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  SELECT * INTO s FROM public.settings WHERE key = p_key;
  cfg := CASE WHEN p_key = 'client.migration_import' THEN public.client_setup_mig_cfg() ELSE public.client_setup_chk_cfg() END;
  RETURN cfg || jsonb_build_object('updated_at', s.updated_at, 'updated_by', s.updated_by,
    'version', public.settings_etag(p_key),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_setup_migration(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; e text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) k WHERE k NOT IN
       ('enabled', 'allowed_entities', 'max_rows', 'max_file_mb', 'duplicate_policy', 'allow_update_existing', 'require_reason', 'allow_undo', 'default_region_code', 'notify_on_complete')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown or missing settings.')));
  END IF;
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' OR jsonb_typeof(p_value -> 'allow_update_existing') <> 'boolean'
     OR jsonb_typeof(p_value -> 'require_reason') <> 'boolean' OR jsonb_typeof(p_value -> 'allow_undo') <> 'boolean'
     OR jsonb_typeof(p_value -> 'notify_on_complete') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The switches must be true or false.')));
  END IF;
  IF jsonb_typeof(p_value -> 'allowed_entities') <> 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allowed_entities', 'invalid', 'A list of entities.')));
  END IF;
  FOR e IN SELECT jsonb_array_elements_text(p_value -> 'allowed_entities') LOOP
    IF e NOT IN ('sites', 'users', 'companies', 'document_types') THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/allowed_entities', 'invalid', 'sites, users, companies or document_types.')));
    END IF;
  END LOOP;
  IF (p_value ->> 'max_rows') !~ '^[0-9]+$' OR (p_value ->> 'max_rows')::integer NOT BETWEEN 1 AND 50000 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_rows', 'invalid', 'Between 1 and 50000.')));
  END IF;
  IF (p_value ->> 'max_file_mb') !~ '^[0-9]+$' OR (p_value ->> 'max_file_mb')::integer NOT BETWEEN 1 AND 50 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/max_file_mb', 'invalid', 'Between 1 and 50.')));
  END IF;
  IF coalesce(p_value ->> 'duplicate_policy', '') NOT IN ('skip', 'update', 'fail') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/duplicate_policy', 'invalid', 'skip, update or fail.')));
  END IF;
  IF p_value -> 'default_region_code' IS NOT NULL AND jsonb_typeof(p_value -> 'default_region_code') NOT IN ('string', 'null') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_region_code', 'invalid', 'A region code or null.')));
  END IF;
  IF nullif(btrim(coalesce(p_value ->> 'default_region_code', '')), '') IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM public.regions WHERE code = btrim(p_value ->> 'default_region_code')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/default_region_code', 'unknown_region', 'This region does not exist.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('client.migration_import', public.client_setup_mig_cfg(), '10870: Client Setup migration/import.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'client.migration_import' FOR UPDATE;
  cur := public.client_setup_settings_json('client.migration_import');
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value || jsonb_build_object('default_region_code', nullif(btrim(coalesce(p_value ->> 'default_region_code', '')), '')),
    updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'client.migration_import';
  res := public.client_setup_settings_json('client.migration_import');
  PERFORM public.log_audit_write('client_setup_migration_settings_update', 'setting', 'client.migration_import', cur, res, btrim(p_reason));
  RETURN res;
END $$;

CREATE OR REPLACE FUNCTION admin_set_client_setup_checklist(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR EXISTS (SELECT 1 FROM jsonb_object_keys(p_value) k WHERE k NOT IN
       ('enabled', 'require_owner', 'require_evidence', 'notify_overdue', 'overdue_grace_days', 'allow_custom_steps')) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'Unknown or missing settings.')));
  END IF;
  IF jsonb_typeof(p_value -> 'enabled') <> 'boolean' OR jsonb_typeof(p_value -> 'require_owner') <> 'boolean'
     OR jsonb_typeof(p_value -> 'require_evidence') <> 'boolean' OR jsonb_typeof(p_value -> 'notify_overdue') <> 'boolean'
     OR jsonb_typeof(p_value -> 'allow_custom_steps') <> 'boolean' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'The switches must be true or false.')));
  END IF;
  IF (p_value ->> 'overdue_grace_days') !~ '^[0-9]+$' OR (p_value ->> 'overdue_grace_days')::integer NOT BETWEEN 0 AND 365 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/overdue_grace_days', 'invalid', 'Between 0 and 365.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('client.commercial_checklist', public.client_setup_chk_cfg(), '10870: Client Setup commercial checklist.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'client.commercial_checklist' FOR UPDATE;
  cur := public.client_setup_settings_json('client.commercial_checklist');
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  UPDATE public.settings SET value = p_value, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE key = 'client.commercial_checklist';
  res := public.client_setup_settings_json('client.commercial_checklist');
  PERFORM public.log_audit_write('client_setup_checklist_settings_update', 'setting', 'client.commercial_checklist', cur, res, btrim(p_reason));
  RETURN res;
END $$;

DROP TRIGGER IF EXISTS b_settings_client_setup_mig ON settings;
DROP TRIGGER IF EXISTS b_settings_client_setup_mig_update ON settings;
DROP TRIGGER IF EXISTS b_settings_client_setup_mig_delete ON settings;
CREATE TRIGGER b_settings_client_setup_mig BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'client.migration_import') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_setup_mig_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.migration_import' OR NEW.key = 'client.migration_import') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_setup_mig_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.migration_import') EXECUTE FUNCTION settings_guarded_keys();
DROP TRIGGER IF EXISTS b_settings_client_setup_chk ON settings;
DROP TRIGGER IF EXISTS b_settings_client_setup_chk_update ON settings;
DROP TRIGGER IF EXISTS b_settings_client_setup_chk_delete ON settings;
CREATE TRIGGER b_settings_client_setup_chk BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'client.commercial_checklist') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_setup_chk_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.commercial_checklist' OR NEW.key = 'client.commercial_checklist') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_client_setup_chk_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'client.commercial_checklist') EXECUTE FUNCTION settings_guarded_keys();

-- ---------------------------------------------------------------- entities

CREATE OR REPLACE FUNCTION client_setup_entities_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN jsonb_build_object('items', jsonb_build_array(
    jsonb_build_object('entity', 'sites', 'natural_key', 'site_code', 'fields', jsonb_build_array(
      jsonb_build_object('code', 'site_code', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'name', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'name_ar', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'region_code', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'address', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'latitude', 'required', false, 'type', 'number'),
      jsonb_build_object('code', 'longitude', 'required', false, 'type', 'number'),
      jsonb_build_object('code', 'site_type', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'project_phase', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'is_active', 'required', false, 'type', 'boolean'))),
    jsonb_build_object('entity', 'users', 'natural_key', 'email', 'fields', jsonb_build_array(
      jsonb_build_object('code', 'email', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'display_name', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'phone', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'locale', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'employee_id', 'required', false, 'type', 'text'))),
    jsonb_build_object('entity', 'companies', 'natural_key', 'name', 'fields', jsonb_build_array(
      jsonb_build_object('code', 'name', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'type', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'company_type', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'contract_ref', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'contract_start', 'required', false, 'type', 'date'),
      jsonb_build_object('code', 'contract_end', 'required', false, 'type', 'date'),
      jsonb_build_object('code', 'is_active', 'required', false, 'type', 'boolean'))),
    jsonb_build_object('entity', 'document_types', 'natural_key', 'code', 'fields', jsonb_build_array(
      jsonb_build_object('code', 'code', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'name_en', 'required', true, 'type', 'text'),
      jsonb_build_object('code', 'name_ar', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'kind', 'required', false, 'type', 'text'),
      jsonb_build_object('code', 'is_mandatory', 'required', false, 'type', 'boolean'),
      jsonb_build_object('code', 'has_expiry', 'required', false, 'type', 'boolean'),
      jsonb_build_object('code', 'is_active', 'required', false, 'type', 'boolean')))));
END $$;

CREATE OR REPLACE FUNCTION client_setup_fields(p_entity text) RETURNS text[]
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_entity
    WHEN 'sites' THEN ARRAY['site_code','name','name_ar','region_code','address','latitude','longitude','site_type','project_phase','is_active']
    WHEN 'users' THEN ARRAY['email','display_name','phone','locale','employee_id']
    WHEN 'companies' THEN ARRAY['name','type','company_type','contract_ref','contract_start','contract_end','is_active']
    WHEN 'document_types' THEN ARRAY['code','name_en','name_ar','kind','is_mandatory','has_expiry','is_active']
    ELSE ARRAY[]::text[] END
$$;

CREATE OR REPLACE FUNCTION client_setup_natural_key(p_entity text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE p_entity WHEN 'sites' THEN 'site_code' WHEN 'users' THEN 'email'
                       WHEN 'companies' THEN 'name' WHEN 'document_types' THEN 'code' END
$$;

-- true/false/1/0/yes/no (any case); anything else is null, which the caller reports as an invalid boolean.
CREATE OR REPLACE FUNCTION client_setup_bool(p text) RETURNS boolean
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE lower(btrim(coalesce(p, '')))
    WHEN 'true' THEN true WHEN '1' THEN true WHEN 'yes' THEN true
    WHEN 'false' THEN false WHEN '0' THEN false WHEN 'no' THEN false END
$$;

CREATE OR REPLACE FUNCTION client_setup_err(p_field text, p_code text, p_message text) RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object('field', p_field, 'code', p_code, 'message', p_message)
$$;

CREATE OR REPLACE FUNCTION client_setup_existing_id(p_entity text, p_key text) RETURNS uuid
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v uuid;
BEGIN
  IF p_key IS NULL THEN RETURN NULL; END IF;
  IF p_entity = 'sites' THEN SELECT id INTO v FROM public.sites WHERE site_code = p_key;
  ELSIF p_entity = 'users' THEN SELECT id INTO v FROM public.users WHERE lower(email) = lower(p_key);
  ELSIF p_entity = 'companies' THEN SELECT id INTO v FROM public.external_parties WHERE name = p_key;
  ELSIF p_entity = 'document_types' THEN SELECT id INTO v FROM public.document_types WHERE code = p_key;
  END IF;
  RETURN v;
END $$;

-- The field-level checks of one mapped row (values are text as read from the file). Returns the list of errors;
-- an empty list means the row can be created or updated. Existence of the natural key is judged by the caller.
CREATE OR REPLACE FUNCTION client_setup_row_errors(p_entity text, p_mapped jsonb, p_cfg jsonb, p_is_create boolean) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE errs jsonb := '[]'::jsonb; f text; v text; req text[];
BEGIN
  req := CASE p_entity WHEN 'sites' THEN ARRAY['site_code','name'] WHEN 'users' THEN ARRAY['email','display_name']
                       WHEN 'companies' THEN ARRAY['name'] WHEN 'document_types' THEN ARRAY['code','name_en'] ELSE ARRAY[]::text[] END;
  FOREACH f IN ARRAY req LOOP
    IF nullif(btrim(coalesce(p_mapped ->> f, '')), '') IS NULL THEN
      errs := errs || jsonb_build_array(public.client_setup_err(f, 'required', 'This field is required.'));
    END IF;
  END LOOP;
  FOREACH f IN ARRAY ARRAY['is_active','is_mandatory','has_expiry'] LOOP
    IF p_mapped ? f AND public.client_setup_bool(p_mapped ->> f) IS NULL THEN
      errs := errs || jsonb_build_array(public.client_setup_err(f, 'invalid_boolean', 'true, false, 1, 0, yes or no.'));
    END IF;
  END LOOP;
  IF p_entity = 'sites' THEN
    FOREACH f IN ARRAY ARRAY['latitude','longitude'] LOOP
      v := p_mapped ->> f;
      IF v IS NOT NULL AND (v !~ '^-?[0-9]+(\.[0-9]+)?$'
         OR (f = 'latitude' AND v::numeric NOT BETWEEN -90 AND 90)
         OR (f = 'longitude' AND v::numeric NOT BETWEEN -180 AND 180)) THEN
        errs := errs || jsonb_build_array(public.client_setup_err(f, 'invalid_number', 'A number in range.'));
      END IF;
    END LOOP;
    v := coalesce(nullif(btrim(coalesce(p_mapped ->> 'region_code', '')), ''), nullif(btrim(coalesce(p_cfg ->> 'default_region_code', '')), ''));
    IF p_is_create AND v IS NULL THEN
      errs := errs || jsonb_build_array(public.client_setup_err('region_code', 'required', 'A region code, or a default region in the settings.'));
    ELSIF v IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.regions WHERE code = v) THEN
      errs := errs || jsonb_build_array(public.client_setup_err('region_code', 'unknown_region', 'This region does not exist.'));
    END IF;
    IF p_is_create AND NOT EXISTS (SELECT 1 FROM public.workflow_definitions WHERE status = 'published') THEN
      errs := errs || jsonb_build_array(public.client_setup_err('site_code', 'no_published_workflow', 'No published workflow version exists yet.'));
    END IF;
  ELSIF p_entity = 'users' THEN
    v := p_mapped ->> 'email';
    IF v IS NOT NULL AND v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' THEN
      errs := errs || jsonb_build_array(public.client_setup_err('email', 'invalid_email', 'A valid email address.'));
    END IF;
    v := p_mapped ->> 'employee_id';
    IF v IS NOT NULL AND v !~ '^[0-9]{4}$' THEN
      errs := errs || jsonb_build_array(public.client_setup_err('employee_id', 'invalid_employee_id', 'Four digits.'));
    ELSIF v IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.employee_id = v
                                     AND lower(u.email) <> lower(coalesce(p_mapped ->> 'email', ''))) THEN
      errs := errs || jsonb_build_array(public.client_setup_err('employee_id', 'duplicate_employee_id', 'Another user already has this employee id.'));
    END IF;
    v := p_mapped ->> 'phone';
    IF v IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v
                                  AND lower(u.email) <> lower(coalesce(p_mapped ->> 'email', ''))) THEN
      errs := errs || jsonb_build_array(public.client_setup_err('phone', 'duplicate_phone', 'Another user already has this phone.'));
    END IF;
    v := p_mapped ->> 'locale';
    IF v IS NOT NULL AND lower(v) NOT IN ('en', 'ar') THEN
      errs := errs || jsonb_build_array(public.client_setup_err('locale', 'invalid_locale', 'en or ar.'));
    END IF;
  ELSIF p_entity = 'companies' THEN
    v := p_mapped ->> 'type';
    IF v IS NOT NULL AND v NOT IN ('cw_contractor', 'te_vendor', 'gecol', 'hlc', 'supplier', 'landlord', 'other') THEN
      errs := errs || jsonb_build_array(public.client_setup_err('type', 'invalid_type', 'cw_contractor, te_vendor, gecol, hlc, supplier, landlord or other.'));
    END IF;
    FOREACH f IN ARRAY ARRAY['contract_start','contract_end'] LOOP
      v := p_mapped ->> f;
      IF v IS NOT NULL AND v !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
        errs := errs || jsonb_build_array(public.client_setup_err(f, 'invalid_date', 'A date as yyyy-mm-dd.'));
      END IF;
    END LOOP;
  ELSIF p_entity = 'document_types' THEN
    v := p_mapped ->> 'kind';
    IF v IS NOT NULL AND v NOT IN ('scanned_document', 'photo', 'email', 'report', 'excel_template') THEN
      errs := errs || jsonb_build_array(public.client_setup_err('kind', 'invalid_kind', 'scanned_document, photo, email, report or excel_template.'));
    END IF;
  END IF;
  RETURN errs;
END $$;

CREATE OR REPLACE FUNCTION client_setup_counts(p_run uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_object(
    'total', count(*),
    'create', count(*) FILTER (WHERE action = 'create'),
    'update', count(*) FILTER (WHERE action = 'update'),
    'skip', count(*) FILTER (WHERE action = 'skip'),
    'error', count(*) FILTER (WHERE action = 'error' OR status = 'error'),
    'applied', count(*) FILTER (WHERE status = 'applied'),
    'skipped', count(*) FILTER (WHERE status = 'skipped'),
    'undone', count(*) FILTER (WHERE status = 'undone'))
  FROM public.client_import_rows WHERE run_id = p_run
$$;

CREATE OR REPLACE FUNCTION client_setup_run_dto(p_run uuid, p_rows_limit integer DEFAULT 200, p_rows_offset integer DEFAULT 0, p_row_status text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r public.client_import_runs%ROWTYPE; rows_j jsonb; row_total bigint;
BEGIN
  SELECT * INTO r FROM public.client_import_runs WHERE id = p_run;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This import run does not exist.')); END IF;
  SELECT count(*) INTO row_total FROM public.client_import_rows
   WHERE run_id = p_run AND (p_row_status IS NULL OR status = p_row_status OR action = p_row_status);
  SELECT coalesce(jsonb_agg(x ORDER BY x.row_no), '[]'::jsonb) INTO rows_j FROM (
    SELECT row_no, source_key, action, status, errors, mapped, target_id
      FROM public.client_import_rows
     WHERE run_id = p_run AND (p_row_status IS NULL OR status = p_row_status OR action = p_row_status)
     ORDER BY row_no LIMIT greatest(coalesce(p_rows_limit, 200), 0) OFFSET greatest(coalesce(p_rows_offset, 0), 0)) x;
  RETURN jsonb_build_object('id', r.id, 'entity', r.entity, 'source_name', r.source_name, 'file_name', r.file_name,
    'format', r.format, 'status', r.status, 'mapping', r.mapping, 'counts', public.client_setup_counts(p_run),
    'rows', rows_j, 'row_total', row_total, 'version', r.version, 'created_at', r.created_at, 'created_by', r.created_by,
    'applied_at', r.applied_at, 'applied_by', r.applied_by, 'undone_at', r.undone_at, 'undone_by', r.undone_by);
END $$;

-- Preview: stage every row, write nothing to the target tables. p_rows is [{row_no, values:{source column: text}}]
-- as parsed by the API; p_mapping is {target field: source column}.
CREATE OR REPLACE FUNCTION client_setup_preview_run(p_entity text, p_source_name text, p_file_name text, p_format text,
  p_mapping jsonb, p_rows jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_mig_cfg(); new_run uuid := gen_random_uuid(); el jsonb; mapped jsonb; errs jsonb;
  act text; st text; src_key text; existing uuid; seen jsonb := '{}'::jsonb; n integer; tgt text; src text; val text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Migration/import is turned off in Client Setup settings.',
      'errors', public.reg_err_item('/entity', 'feature_disabled', 'Migration/import is turned off.')));
  END IF;
  IF p_entity NOT IN ('sites', 'users', 'companies', 'document_types')
     OR NOT (cfg -> 'allowed_entities' @> jsonb_build_array(p_entity)) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'This entity is not allowed in Client Setup settings.'));
  END IF;
  IF p_format NOT IN ('csv', 'tsv', 'json', 'xlsx') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/format', 'invalid', 'csv, tsv, json or xlsx.')));
  END IF;
  IF coalesce((cfg ->> 'require_reason')::boolean, true) THEN PERFORM public.calc_require_reason(p_reason); END IF;
  IF p_mapping IS NULL OR jsonb_typeof(p_mapping) <> 'object' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mapping', 'invalid', 'An object of target field to source column.')));
  END IF;
  FOR tgt, src IN SELECT e.k, e.v #>> '{}' FROM jsonb_each(p_mapping) e(k, v) LOOP
    IF NOT (tgt = ANY (public.client_setup_fields(p_entity))) OR nullif(btrim(coalesce(src, '')), '') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/mapping/' || tgt, 'invalid', 'Not a field of ' || p_entity || '.')));
    END IF;
  END LOOP;
  IF NOT (p_mapping ? public.client_setup_natural_key(p_entity)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/mapping', 'required', 'Map the natural key ' || public.client_setup_natural_key(p_entity) || '.')));
  END IF;
  IF p_rows IS NULL OR jsonb_typeof(p_rows) <> 'array' OR jsonb_array_length(p_rows) = 0 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/rows', 'required', 'The file holds no data rows.')));
  END IF;
  IF jsonb_array_length(p_rows) > (cfg ->> 'max_rows')::integer THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The file holds more rows than the settings allow.',
      'errors', public.reg_err_item('/rows', 'too_many_rows', 'At most ' || (cfg ->> 'max_rows') || ' rows.')));
  END IF;

  INSERT INTO public.client_import_runs (id, entity, source_name, file_name, format, status, mapping, reason, created_by)
  VALUES (new_run, p_entity, left(coalesce(p_source_name, ''), 200), left(coalesce(p_file_name, ''), 200), p_format,
          'previewed', p_mapping, nullif(btrim(coalesce(p_reason, '')), ''), public.app_actor());

  FOR el IN SELECT x FROM jsonb_array_elements(p_rows) x LOOP
    mapped := '{}'::jsonb;
    FOR tgt, src IN SELECT e.k, e.v #>> '{}' FROM jsonb_each(p_mapping) e(k, v) LOOP
      val := nullif(btrim(coalesce(el -> 'values' ->> src, '')), '');
      IF val IS NOT NULL THEN mapped := mapped || jsonb_build_object(tgt, CASE WHEN tgt = 'email' THEN lower(val) ELSE val END); END IF;
    END LOOP;
    src_key := mapped ->> public.client_setup_natural_key(p_entity);
    existing := public.client_setup_existing_id(p_entity, src_key);
    errs := public.client_setup_row_errors(p_entity, mapped, cfg, existing IS NULL);
    IF src_key IS NOT NULL AND seen ? lower(src_key) THEN
      errs := errs || jsonb_build_array(public.client_setup_err(public.client_setup_natural_key(p_entity), 'duplicate_in_file',
        'Row ' || (seen ->> lower(src_key)) || ' of this file is the same record.'));
    ELSIF src_key IS NOT NULL THEN
      seen := seen || jsonb_build_object(lower(src_key), el ->> 'row_no');
    END IF;
    IF jsonb_array_length(errs) > 0 THEN act := 'error'; st := 'error';
    ELSIF existing IS NOT NULL AND (cfg ->> 'duplicate_policy') = 'fail' THEN
      act := 'error'; st := 'error';
      errs := jsonb_build_array(public.client_setup_err(public.client_setup_natural_key(p_entity), 'duplicate_existing', 'This record already exists.'));
    ELSIF existing IS NOT NULL AND (cfg ->> 'duplicate_policy') = 'update' AND coalesce((cfg ->> 'allow_update_existing')::boolean, false) THEN
      act := 'update'; st := 'previewed';
    ELSIF existing IS NOT NULL THEN act := 'skip'; st := 'previewed';
    ELSE act := 'create'; st := 'previewed';
    END IF;
    INSERT INTO public.client_import_rows (run_id, row_no, source_key, action, status, mapped, raw, errors, target_id)
    VALUES (new_run, (el ->> 'row_no')::integer, src_key, act, st, mapped, coalesce(el -> 'values', '{}'::jsonb), errs, existing);
  END LOOP;

  UPDATE public.client_import_runs SET counts = public.client_setup_counts(new_run) WHERE id = new_run;
  SELECT count(*) INTO n FROM public.client_import_rows WHERE run_id = new_run;
  PERFORM public.log_audit_write('client_setup_import_preview', 'client_import_run', new_run::text, NULL,
    jsonb_build_object('entity', p_entity, 'file_name', left(coalesce(p_file_name, ''), 200), 'format', p_format,
      'counts', public.client_setup_counts(new_run)), nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN public.client_setup_run_dto(new_run, 200, 0, NULL);
END $$;

CREATE OR REPLACE FUNCTION client_setup_runs_json(p_limit integer DEFAULT 50, p_offset integer DEFAULT 0) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE items jsonb; total bigint;
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  SELECT count(*) INTO total FROM public.client_import_runs;
  SELECT coalesce(jsonb_agg(x ORDER BY x.created_at DESC), '[]'::jsonb) INTO items FROM (
    SELECT id, entity, source_name, file_name, format, status, mapping, version, created_at, created_by,
           applied_at, applied_by, undone_at, undone_by, public.client_setup_counts(id) AS counts
      FROM public.client_import_runs ORDER BY created_at DESC
     LIMIT least(greatest(coalesce(p_limit, 50), 1), 200) OFFSET greatest(coalesce(p_offset, 0), 0)) x;
  RETURN jsonb_build_object('items', items, 'total', total);
END $$;

CREATE OR REPLACE FUNCTION client_setup_run_json(p_run uuid, p_rows_limit integer DEFAULT 200, p_rows_offset integer DEFAULT 0, p_row_status text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  RETURN public.client_setup_run_dto(p_run, least(greatest(coalesce(p_rows_limit, 200), 0), 1000), p_rows_offset, p_row_status);
END $$;

CREATE OR REPLACE FUNCTION client_setup_report_rows(p_run uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE out_j jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  IF NOT EXISTS (SELECT 1 FROM public.client_import_runs WHERE id = p_run) THEN
    PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This import run does not exist.'));
  END IF;
  SELECT coalesce(jsonb_agg(x ORDER BY x.row_no), '[]'::jsonb) INTO out_j FROM (
    SELECT row_no, source_key, action, status, errors, target_id
      FROM public.client_import_rows WHERE run_id = p_run ORDER BY row_no) x;
  RETURN out_j;
END $$;

-- ---------------------------------------------------------------- apply / undo

-- One row of an apply: insert or update the target, snapshot the before values of an update.
-- Runs inside the caller's per-row savepoint; a failure raises and the caller records it on the row.
CREATE OR REPLACE FUNCTION client_setup_apply_row(p_entity text, p_row public.client_import_rows, p_cfg jsonb) RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m jsonb := p_row.mapped; tid uuid; snap jsonb; region integer; wf uuid;
BEGIN
  IF p_row.action = 'create' THEN
    IF p_entity = 'sites' THEN
      SELECT id INTO region FROM public.regions
       WHERE code = coalesce(nullif(btrim(coalesce(m ->> 'region_code', '')), ''), nullif(btrim(coalesce(p_cfg ->> 'default_region_code', '')), ''));
      IF region IS NULL THEN RAISE EXCEPTION 'unknown region'; END IF;
      SELECT id INTO wf FROM public.workflow_definitions WHERE status = 'published' ORDER BY version DESC LIMIT 1;
      IF wf IS NULL THEN RAISE EXCEPTION 'no published workflow version'; END IF;
      INSERT INTO public.sites (site_code, name, name_ar, region_id, workflow_version_id, address, latitude, longitude, site_type, project_phase, is_active)
      VALUES (m ->> 'site_code', m ->> 'name', m ->> 'name_ar', region, wf, m ->> 'address',
              (m ->> 'latitude')::numeric, (m ->> 'longitude')::numeric, m ->> 'site_type', m ->> 'project_phase',
              coalesce(public.client_setup_bool(m ->> 'is_active'), true))
      RETURNING id INTO tid;
    ELSIF p_entity = 'users' THEN
      INSERT INTO public.users (email, display_name, phone, locale, employee_id, status)
      VALUES (lower(m ->> 'email'), m ->> 'display_name', m ->> 'phone', lower(coalesce(m ->> 'locale', 'en')),
              m ->> 'employee_id', 'pending_assignment')
      RETURNING id INTO tid;
    ELSIF p_entity = 'companies' THEN
      INSERT INTO public.external_parties (name, type, company_type, contract_ref, contract_start, contract_end, is_active)
      VALUES (m ->> 'name', coalesce(m ->> 'type', 'other')::public."ExternalPartyType", m ->> 'company_type', m ->> 'contract_ref',
              (m ->> 'contract_start')::date, (m ->> 'contract_end')::date,
              coalesce(public.client_setup_bool(m ->> 'is_active'), true))
      RETURNING id INTO tid;
    ELSIF p_entity = 'document_types' THEN
      INSERT INTO public.document_types (code, name_en, name_ar, kind, is_mandatory, has_expiry, is_active)
      VALUES (m ->> 'code', m ->> 'name_en', m ->> 'name_ar', coalesce(m ->> 'kind', 'scanned_document')::public."DocKind",
              coalesce(public.client_setup_bool(m ->> 'is_mandatory'), true),
              coalesce(public.client_setup_bool(m ->> 'has_expiry'), false),
              coalesce(public.client_setup_bool(m ->> 'is_active'), true))
      RETURNING id INTO tid;
    END IF;
    UPDATE public.client_import_rows SET status = 'applied', target_id = tid WHERE id = p_row.id;
    RETURN tid;
  END IF;

  tid := p_row.target_id;
  IF tid IS NULL THEN RAISE EXCEPTION 'the existing record is no longer there'; END IF;
  IF p_entity = 'sites' THEN
    SELECT jsonb_build_object('name', name, 'name_ar', name_ar, 'region_code', (SELECT code FROM public.regions WHERE id = sites.region_id),
             'address', address, 'latitude', latitude, 'longitude', longitude, 'site_type', site_type,
             'project_phase', project_phase, 'is_active', is_active) INTO snap FROM public.sites WHERE id = tid;
    IF snap IS NULL THEN RAISE EXCEPTION 'the existing record is no longer there'; END IF;
    IF m ? 'region_code' THEN
      SELECT id INTO region FROM public.regions WHERE code = m ->> 'region_code';
      IF region IS NULL THEN RAISE EXCEPTION 'unknown region'; END IF;
    END IF;
    UPDATE public.sites SET
      name = CASE WHEN m ? 'name' THEN m ->> 'name' ELSE name END,
      name_ar = CASE WHEN m ? 'name_ar' THEN m ->> 'name_ar' ELSE name_ar END,
      region_id = CASE WHEN m ? 'region_code' THEN region ELSE region_id END,
      address = CASE WHEN m ? 'address' THEN m ->> 'address' ELSE address END,
      latitude = CASE WHEN m ? 'latitude' THEN (m ->> 'latitude')::numeric ELSE latitude END,
      longitude = CASE WHEN m ? 'longitude' THEN (m ->> 'longitude')::numeric ELSE longitude END,
      site_type = CASE WHEN m ? 'site_type' THEN m ->> 'site_type' ELSE site_type END,
      project_phase = CASE WHEN m ? 'project_phase' THEN m ->> 'project_phase' ELSE project_phase END,
      is_active = CASE WHEN m ? 'is_active' THEN public.client_setup_bool(m ->> 'is_active') ELSE is_active END,
      updated_at = clock_timestamp()
    WHERE id = tid;
  ELSIF p_entity = 'users' THEN
    SELECT jsonb_build_object('display_name', display_name, 'phone', phone, 'locale', locale, 'employee_id', employee_id)
      INTO snap FROM public.users WHERE id = tid;
    IF snap IS NULL THEN RAISE EXCEPTION 'the existing record is no longer there'; END IF;
    UPDATE public.users SET
      display_name = CASE WHEN m ? 'display_name' THEN m ->> 'display_name' ELSE display_name END,
      phone = CASE WHEN m ? 'phone' THEN m ->> 'phone' ELSE phone END,
      locale = CASE WHEN m ? 'locale' THEN lower(m ->> 'locale') ELSE locale END,
      employee_id = CASE WHEN m ? 'employee_id' THEN m ->> 'employee_id' ELSE employee_id END,
      updated_at = clock_timestamp()
    WHERE id = tid;
  ELSIF p_entity = 'companies' THEN
    SELECT jsonb_build_object('type', type::text, 'company_type', company_type, 'contract_ref', contract_ref,
             'contract_start', contract_start, 'contract_end', contract_end, 'is_active', is_active)
      INTO snap FROM public.external_parties WHERE id = tid;
    IF snap IS NULL THEN RAISE EXCEPTION 'the existing record is no longer there'; END IF;
    UPDATE public.external_parties SET
      type = CASE WHEN m ? 'type' THEN (m ->> 'type')::public."ExternalPartyType" ELSE type END,
      company_type = CASE WHEN m ? 'company_type' THEN m ->> 'company_type' ELSE company_type END,
      contract_ref = CASE WHEN m ? 'contract_ref' THEN m ->> 'contract_ref' ELSE contract_ref END,
      contract_start = CASE WHEN m ? 'contract_start' THEN (m ->> 'contract_start')::date ELSE contract_start END,
      contract_end = CASE WHEN m ? 'contract_end' THEN (m ->> 'contract_end')::date ELSE contract_end END,
      is_active = CASE WHEN m ? 'is_active' THEN public.client_setup_bool(m ->> 'is_active') ELSE is_active END
    WHERE id = tid;
  ELSIF p_entity = 'document_types' THEN
    SELECT jsonb_build_object('name_en', name_en, 'name_ar', name_ar, 'kind', kind::text, 'is_mandatory', is_mandatory,
             'has_expiry', has_expiry, 'is_active', is_active) INTO snap FROM public.document_types WHERE id = tid;
    IF snap IS NULL THEN RAISE EXCEPTION 'the existing record is no longer there'; END IF;
    UPDATE public.document_types SET
      name_en = CASE WHEN m ? 'name_en' THEN m ->> 'name_en' ELSE name_en END,
      name_ar = CASE WHEN m ? 'name_ar' THEN m ->> 'name_ar' ELSE name_ar END,
      kind = CASE WHEN m ? 'kind' THEN (m ->> 'kind')::public."DocKind" ELSE kind END,
      is_mandatory = CASE WHEN m ? 'is_mandatory' THEN public.client_setup_bool(m ->> 'is_mandatory') ELSE is_mandatory END,
      has_expiry = CASE WHEN m ? 'has_expiry' THEN public.client_setup_bool(m ->> 'has_expiry') ELSE has_expiry END,
      is_active = CASE WHEN m ? 'is_active' THEN public.client_setup_bool(m ->> 'is_active') ELSE is_active END,
      updated_at = clock_timestamp()
    WHERE id = tid;
  END IF;
  UPDATE public.client_import_rows SET status = 'applied', before = snap WHERE id = p_row.id;
  RETURN tid;
END $$;

-- ---------------------------------------------------------------- notifications (the central unit, notify_emit)
-- Both sends are off by default and follow the section settings. The kinds are registered in notif_catalogue below,
-- so the type and method settings of the central notifications unit govern them like every other kind.

-- Import complete: with notify_on_complete on, every System Admin is told the run finished, with its counts.
CREATE OR REPLACE FUNCTION client_setup_notify_import(p_run uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_mig_cfg(); r public.client_import_runs%ROWTYPE; c jsonb; rcpts uuid[];
BEGIN
  IF coalesce((cfg ->> 'notify_on_complete')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  SELECT * INTO r FROM public.client_import_runs WHERE id = p_run;
  IF NOT FOUND OR r.status <> 'applied' THEN RETURN 0; END IF;
  SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
  IF rcpts IS NULL THEN RETURN 0; END IF;
  c := public.client_setup_counts(p_run);
  RETURN public.notify_emit(rcpts, 'client_setup_import', 'Client data import complete',
    'The ' || r.entity || ' import' || CASE WHEN r.file_name <> '' THEN ' (' || r.file_name || ')' ELSE '' END
      || ' finished: ' || (c ->> 'applied') || ' applied, ' || (c ->> 'skipped') || ' skipped, '
      || (c ->> 'error') || ' errors of ' || (c ->> 'total') || ' rows.',
    '/admin/settings/client-setup/import', NULL, NULL, 'client_setup');
END $$;

-- Checklist overdue: with the checklist on and notify_overdue on, each overdue step (past its due date plus the grace
-- days, not done) tells its owner, or every System Admin when it has no owner. The daily job calls this; the
-- title-window dedupe keeps it to one notice per person, step and due date per day.
CREATE OR REPLACE FUNCTION client_setup_checklist_overdue_notify() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_chk_cfg(); item public.commercial_checklist_items%ROWTYPE; rcpts uuid[]; n integer := 0;
BEGIN
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  IF coalesce((cfg ->> 'notify_overdue')::boolean, false) IS NOT TRUE THEN RETURN 0; END IF;
  FOR item IN SELECT * FROM public.commercial_checklist_items
               WHERE due_date IS NOT NULL AND status NOT IN ('done', 'not_applicable')
                 AND due_date < current_date - coalesce((cfg ->> 'overdue_grace_days')::integer, 0)
               ORDER BY sort_order, created_at LOOP
    IF item.owner_id IS NOT NULL THEN
      rcpts := ARRAY[item.owner_id];
    ELSE
      SELECT array_agg(u) INTO rcpts FROM public.notify_admin_ids() u;
    END IF;
    IF rcpts IS NOT NULL THEN
      n := n + public.notify_emit(rcpts, 'client_setup_checklist_overdue',
        'Client setup step overdue: ' || item.title_en,
        'The commercial checklist step "' || item.title_en || '" was due on ' || item.due_date::text
          || ' and is still ' || replace(item.status, '_', ' ') || '.',
        '/admin/settings/client-setup/checklist', NULL, NULL, 'client_setup', 'title_window', interval '1 day');
    END IF;
  END LOOP;
  RETURN n;
END $$;

CREATE OR REPLACE FUNCTION client_setup_apply_run(p_run uuid, p_version integer, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_mig_cfg(); r public.client_import_runs%ROWTYPE; row_r public.client_import_rows%ROWTYPE; msg text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Migration/import is turned off in Client Setup settings.'));
  END IF;
  IF coalesce((cfg ->> 'require_reason')::boolean, true) THEN PERFORM public.calc_require_reason(p_reason); END IF;
  SELECT * INTO r FROM public.client_import_runs WHERE id = p_run FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This import run does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> r.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF r.status <> 'previewed' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only a previewed run can be applied (it is ' || r.status || ').'));
  END IF;
  FOR row_r IN SELECT * FROM public.client_import_rows WHERE run_id = p_run ORDER BY row_no LOOP
    IF row_r.action = 'skip' THEN
      UPDATE public.client_import_rows SET status = 'skipped' WHERE id = row_r.id;
    ELSIF row_r.action IN ('create', 'update') THEN
      BEGIN
        PERFORM public.client_setup_apply_row(r.entity, row_r, cfg);
      EXCEPTION WHEN OTHERS THEN
        GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
        UPDATE public.client_import_rows
           SET status = 'error',
               errors = errors || jsonb_build_array(public.client_setup_err(NULL, 'apply_failed', left(msg, 300)))
         WHERE id = row_r.id;
      END;
    END IF;
  END LOOP;
  UPDATE public.client_import_runs SET status = 'applied', version = version + 1, counts = public.client_setup_counts(p_run),
    applied_by = public.app_actor(), applied_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = p_run;
  PERFORM public.log_audit_write('client_setup_import_apply', 'client_import_run', p_run::text,
    jsonb_build_object('status', 'previewed'),
    jsonb_build_object('status', 'applied', 'entity', r.entity, 'counts', public.client_setup_counts(p_run),
      'notify_on_complete', coalesce((cfg ->> 'notify_on_complete')::boolean, false)),
    nullif(btrim(coalesce(p_reason, '')), ''));
  PERFORM public.client_setup_notify_import(p_run);
  RETURN public.client_setup_run_dto(p_run, 200, 0, NULL);
END $$;

-- One row of an undo: a created record is deactivated, an updated record goes back to its before snapshot.
CREATE OR REPLACE FUNCTION client_setup_undo_row(p_entity text, p_row public.client_import_rows) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE b jsonb := p_row.before; region integer;
BEGIN
  IF p_row.target_id IS NULL THEN RAISE EXCEPTION 'the record is no longer there'; END IF;
  IF p_row.action = 'create' THEN
    IF p_entity = 'sites' THEN UPDATE public.sites SET is_active = false, updated_at = clock_timestamp() WHERE id = p_row.target_id;
    ELSIF p_entity = 'users' THEN UPDATE public.users SET status = 'disabled', updated_at = clock_timestamp() WHERE id = p_row.target_id;
    ELSIF p_entity = 'companies' THEN UPDATE public.external_parties SET is_active = false WHERE id = p_row.target_id;
    ELSIF p_entity = 'document_types' THEN UPDATE public.document_types SET is_active = false, updated_at = clock_timestamp() WHERE id = p_row.target_id;
    END IF;
  ELSE
    IF b IS NULL THEN RAISE EXCEPTION 'the row holds no before values to restore'; END IF;
    IF p_entity = 'sites' THEN
      SELECT id INTO region FROM public.regions WHERE code = b ->> 'region_code';
      UPDATE public.sites SET name = b ->> 'name', name_ar = b ->> 'name_ar',
        region_id = coalesce(region, region_id), address = b ->> 'address',
        latitude = (b ->> 'latitude')::numeric, longitude = (b ->> 'longitude')::numeric,
        site_type = b ->> 'site_type', project_phase = b ->> 'project_phase',
        is_active = coalesce((b ->> 'is_active')::boolean, is_active), updated_at = clock_timestamp()
      WHERE id = p_row.target_id;
    ELSIF p_entity = 'users' THEN
      UPDATE public.users SET display_name = b ->> 'display_name', phone = b ->> 'phone',
        locale = coalesce(b ->> 'locale', locale), employee_id = b ->> 'employee_id', updated_at = clock_timestamp()
      WHERE id = p_row.target_id;
    ELSIF p_entity = 'companies' THEN
      UPDATE public.external_parties SET type = coalesce((b ->> 'type')::public."ExternalPartyType", type),
        company_type = b ->> 'company_type', contract_ref = b ->> 'contract_ref',
        contract_start = (b ->> 'contract_start')::date, contract_end = (b ->> 'contract_end')::date,
        is_active = coalesce((b ->> 'is_active')::boolean, is_active)
      WHERE id = p_row.target_id;
    ELSIF p_entity = 'document_types' THEN
      UPDATE public.document_types SET name_en = b ->> 'name_en', name_ar = b ->> 'name_ar',
        kind = coalesce((b ->> 'kind')::public."DocKind", kind),
        is_mandatory = coalesce((b ->> 'is_mandatory')::boolean, is_mandatory),
        has_expiry = coalesce((b ->> 'has_expiry')::boolean, has_expiry),
        is_active = coalesce((b ->> 'is_active')::boolean, is_active), updated_at = clock_timestamp()
      WHERE id = p_row.target_id;
    END IF;
  END IF;
  UPDATE public.client_import_rows SET status = 'undone' WHERE id = p_row.id;
END $$;

CREATE OR REPLACE FUNCTION client_setup_undo_run(p_run uuid, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_mig_cfg(); r public.client_import_runs%ROWTYPE; row_r public.client_import_rows%ROWTYPE; msg text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  IF coalesce((cfg ->> 'allow_undo')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Undo is turned off in Client Setup settings.'));
  END IF;
  IF coalesce((cfg ->> 'require_reason')::boolean, true) THEN PERFORM public.calc_require_reason(p_reason); END IF;
  SELECT * INTO r FROM public.client_import_runs WHERE id = p_run FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This import run does not exist.')); END IF;
  IF r.status <> 'applied' THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'Only an applied run can be undone (it is ' || r.status || ').'));
  END IF;
  FOR row_r IN SELECT * FROM public.client_import_rows WHERE run_id = p_run AND status = 'applied' ORDER BY row_no DESC LOOP
    BEGIN
      PERFORM public.client_setup_undo_row(r.entity, row_r);
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS msg = MESSAGE_TEXT;
      UPDATE public.client_import_rows
         SET errors = errors || jsonb_build_array(public.client_setup_err(NULL, 'undo_failed', left(msg, 300)))
       WHERE id = row_r.id;
    END;
  END LOOP;
  UPDATE public.client_import_runs SET status = 'undone', version = version + 1, counts = public.client_setup_counts(p_run),
    undone_by = public.app_actor(), undone_at = clock_timestamp(), updated_at = clock_timestamp() WHERE id = p_run;
  PERFORM public.log_audit_write('client_setup_import_undo', 'client_import_run', p_run::text,
    jsonb_build_object('status', 'applied'),
    jsonb_build_object('status', 'undone', 'entity', r.entity, 'counts', public.client_setup_counts(p_run)),
    nullif(btrim(coalesce(p_reason, '')), ''));
  RETURN public.client_setup_run_dto(p_run, 200, 0, NULL);
END $$;

-- ---------------------------------------------------------------- commercial checklist

-- The default sale-to-operation steps. Seeded by this migration and re-added by the reset door when missing;
-- existing rows (progress, custom steps) are never touched.
CREATE OR REPLACE FUNCTION client_setup_seed_checklist() RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer;
BEGIN
  INSERT INTO public.commercial_checklist_items (step_key, title_en, title_ar, description_en, description_ar, link, sort_order, is_default) VALUES
    ('installation', 'Installation', 'التثبيت', 'The system is installed and reachable.', 'تم تثبيت النظام ويمكن الوصول إليه.', '/admin/settings/client-setup', 10, true),
    ('branding', 'Branding', 'الهوية البصرية', 'Client name, logo and colours are set.', 'تم ضبط اسم العميل والشعار والألوان.', '/admin/settings/client-setup', 20, true),
    ('trial', 'Trial / demo', 'التجربة', 'Trial or demo period is configured.', 'تم إعداد فترة التجربة.', '/admin/settings/client-setup', 30, true),
    ('users', 'Users', 'المستخدمون', 'The starting users are created.', 'تم إنشاء المستخدمين الأساسيين.', '/admin/settings/security/staff', 40, true),
    ('permissions', 'Permissions', 'الصلاحيات', 'Roles and permissions are assigned.', 'تم إسناد الأدوار والصلاحيات.', '/admin/settings/security/staff', 50, true),
    ('data_import', 'Data import', 'استيراد البيانات', 'The starting data is imported.', 'تم استيراد البيانات الأساسية.', '/admin/settings/client-setup', 60, true),
    ('documents', 'Documents', 'المستندات', 'Document types are configured.', 'تم إعداد أنواع المستندات.', '/admin/settings/client-setup', 70, true),
    ('training', 'Training', 'التدريب', 'The client team is trained.', 'تم تدريب فريق العميل.', '/admin/settings/client-setup', 80, true),
    ('go_live', 'Go live', 'الإطلاق', 'The system is live for the client.', 'النظام يعمل لدى العميل.', '/admin/settings/client-setup', 90, true)
  ON CONFLICT (step_key) DO NOTHING;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

SELECT public.client_setup_seed_checklist();

-- Live verify state of a default step, computed from the current data where that is possible.
CREATE OR REPLACE FUNCTION client_setup_verify(p_step_key text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n bigint; ok boolean;
BEGIN
  IF p_step_key = 'installation' THEN
    SELECT count(*) INTO n FROM public.settings;
    RETURN jsonb_build_object('state', CASE WHEN n > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN n > 0 THEN 'Settings are stored.' ELSE 'No settings are stored yet.' END);
  ELSIF p_step_key = 'branding' THEN
    SELECT EXISTS (SELECT 1 FROM public.settings WHERE key IN ('ui.product_name', 'ui.identity')
                    AND value IS NOT NULL AND value::text NOT IN ('null', '""', '{}')) INTO ok;
    RETURN jsonb_build_object('state', CASE WHEN ok THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN ok THEN 'Product identity is set.' ELSE 'Product identity is not set yet.' END);
  ELSIF p_step_key = 'trial' THEN
    SELECT EXISTS (SELECT 1 FROM public.settings WHERE (key LIKE '%trial%' OR key LIKE '%demo%')
                    AND (value::text = 'true' OR coalesce(value ->> 'enabled', '') = 'true')) INTO ok;
    RETURN jsonb_build_object('state', CASE WHEN ok THEN 'verified' ELSE 'not_verified' END,
      'detail', CASE WHEN ok THEN 'A trial or demo setting is on.' ELSE 'No trial or demo setting is on.' END);
  ELSIF p_step_key = 'users' THEN
    SELECT count(*) INTO n FROM public.users WHERE status = 'active' AND deleted_at IS NULL;
    RETURN jsonb_build_object('state', CASE WHEN n > 1 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' active users.');
  ELSIF p_step_key = 'permissions' THEN
    SELECT count(*) INTO n FROM public.user_role_assignments WHERE valid_to IS NULL OR valid_to > now();
    RETURN jsonb_build_object('state', CASE WHEN n > 1 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' role assignments.');
  ELSIF p_step_key = 'data_import' THEN
    SELECT count(*) INTO n FROM public.client_import_runs WHERE status = 'applied';
    RETURN jsonb_build_object('state', CASE WHEN n > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' applied import runs.');
  ELSIF p_step_key = 'documents' THEN
    SELECT count(*) INTO n FROM public.document_types WHERE is_active;
    RETURN jsonb_build_object('state', CASE WHEN n > 0 THEN 'verified' ELSE 'not_verified' END,
      'detail', n || ' active document types.');
  END IF;
  RETURN jsonb_build_object('state', 'manual', 'detail', 'Checked by hand.');
END $$;

CREATE OR REPLACE FUNCTION client_setup_checklist_items_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_chk_cfg(); items jsonb; total bigint; done_n bigint; blocked_n bigint; overdue_n bigint;
BEGIN
  PERFORM public.calc_require_admin('settings', false);
  SELECT coalesce(jsonb_agg(x ORDER BY x.sort_order, x.created_at), '[]'::jsonb) INTO items FROM (
    SELECT i.id, i.step_key, i.title_en, i.title_ar, i.description_en, i.description_ar, i.link, i.sort_order, i.status,
           i.owner_id, u.display_name AS owner_name, i.due_date, i.completed_at, i.completed_by, i.evidence_link, i.notes,
           i.is_default, public.client_setup_verify(i.step_key) AS verify, i.version, i.updated_at, i.created_at
      FROM public.commercial_checklist_items i LEFT JOIN public.users u ON u.id = i.owner_id) x;
  SELECT count(*), count(*) FILTER (WHERE status IN ('done', 'not_applicable')),
         count(*) FILTER (WHERE status = 'blocked'),
         count(*) FILTER (WHERE due_date IS NOT NULL AND status NOT IN ('done', 'not_applicable')
                           AND due_date < current_date - coalesce((cfg ->> 'overdue_grace_days')::integer, 0))
    INTO total, done_n, blocked_n, overdue_n FROM public.commercial_checklist_items;
  RETURN jsonb_build_object('items', items, 'summary', jsonb_build_object(
    'total', total, 'done', done_n, 'blocked', blocked_n, 'overdue', overdue_n,
    'percent', CASE WHEN total = 0 THEN 0 ELSE round(done_n * 100.0 / total)::integer END));
END $$;

CREATE OR REPLACE FUNCTION client_setup_checklist_add(p_item jsonb, p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_chk_cfg(); new_id uuid;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The commercial checklist is turned off in Client Setup settings.'));
  END IF;
  IF coalesce((cfg ->> 'allow_custom_steps')::boolean, true) IS NOT TRUE THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Custom steps are turned off in Client Setup settings.'));
  END IF;
  IF coalesce(p_item ->> 'step_key', '') !~ '^[a-z][a-z0-9_]{1,60}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/step_key', 'invalid', 'Lower-case letters, digits and underscores.')));
  END IF;
  IF nullif(btrim(coalesce(p_item ->> 'title_en', '')), '') IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/title_en', 'required', 'A title is required.')));
  END IF;
  IF EXISTS (SELECT 1 FROM public.commercial_checklist_items WHERE step_key = p_item ->> 'step_key') THEN
    PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'A step with this key already exists.'));
  END IF;
  INSERT INTO public.commercial_checklist_items (step_key, title_en, title_ar, description_en, description_ar, link, sort_order, is_default, created_by, updated_by)
  VALUES (p_item ->> 'step_key', btrim(p_item ->> 'title_en'), coalesce(p_item ->> 'title_ar', ''),
          coalesce(p_item ->> 'description_en', ''), coalesce(p_item ->> 'description_ar', ''),
          coalesce(p_item ->> 'link', ''), coalesce((p_item ->> 'sort_order')::integer, 100), false,
          public.app_actor(), public.app_actor())
  RETURNING id INTO new_id;
  PERFORM public.log_audit_write('client_setup_checklist_add', 'commercial_checklist_item', new_id::text, NULL,
    jsonb_build_object('step_key', p_item ->> 'step_key', 'title_en', btrim(p_item ->> 'title_en')), btrim(p_reason));
  RETURN public.client_setup_checklist_items_json();
END $$;

CREATE OR REPLACE FUNCTION client_setup_checklist_patch(p_id uuid, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cfg jsonb := public.client_setup_chk_cfg(); cur public.commercial_checklist_items%ROWTYPE;
  new_status text; new_owner uuid; new_evidence text;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF coalesce((cfg ->> 'enabled')::boolean, false) IS NOT TRUE THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The commercial checklist is turned off in Client Setup settings.'));
  END IF;
  SELECT * INTO cur FROM public.commercial_checklist_items WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'This checklist step does not exist.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  new_status := coalesce(nullif(p_patch ->> 'status', ''), cur.status);
  IF new_status NOT IN ('pending', 'in_progress', 'done', 'blocked', 'not_applicable') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/status', 'invalid', 'pending, in_progress, done, blocked or not_applicable.')));
  END IF;
  new_owner := CASE WHEN p_patch ? 'owner_id' THEN nullif(p_patch ->> 'owner_id', '')::uuid ELSE cur.owner_id END;
  IF new_owner IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.users WHERE id = new_owner) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_id', 'unknown_user', 'This user does not exist.')));
  END IF;
  new_evidence := CASE WHEN p_patch ? 'evidence_link' THEN nullif(btrim(coalesce(p_patch ->> 'evidence_link', '')), '') ELSE cur.evidence_link END;
  IF new_status = 'done' AND coalesce((cfg ->> 'require_evidence')::boolean, false) AND new_evidence IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/evidence_link', 'required', 'Evidence is required to mark this step done.')));
  END IF;
  IF new_status = 'done' AND coalesce((cfg ->> 'require_owner')::boolean, false) AND new_owner IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/owner_id', 'required', 'An owner is required to mark this step done.')));
  END IF;
  IF (p_patch ->> 'due_date') IS NOT NULL AND (p_patch ->> 'due_date') <> '' AND (p_patch ->> 'due_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/due_date', 'invalid_date', 'A date as yyyy-mm-dd.')));
  END IF;
  UPDATE public.commercial_checklist_items SET
    status = new_status,
    owner_id = new_owner,
    due_date = CASE WHEN p_patch ? 'due_date' THEN nullif(p_patch ->> 'due_date', '')::date ELSE due_date END,
    evidence_link = new_evidence,
    notes = CASE WHEN p_patch ? 'notes' THEN nullif(btrim(coalesce(p_patch ->> 'notes', '')), '') ELSE notes END,
    completed_at = CASE WHEN new_status = 'done' AND cur.status <> 'done' THEN clock_timestamp()
                        WHEN new_status <> 'done' THEN NULL ELSE completed_at END,
    completed_by = CASE WHEN new_status = 'done' AND cur.status <> 'done' THEN public.app_actor()
                        WHEN new_status <> 'done' THEN NULL ELSE completed_by END,
    version = version + 1, updated_by = public.app_actor(), updated_at = clock_timestamp()
  WHERE id = p_id;
  PERFORM public.log_audit_write('client_setup_checklist_patch', 'commercial_checklist_item', p_id::text,
    jsonb_build_object('step_key', cur.step_key, 'status', cur.status, 'owner_id', cur.owner_id, 'due_date', cur.due_date),
    jsonb_build_object('step_key', cur.step_key, 'status', new_status, 'owner_id', new_owner,
      'due_date', CASE WHEN p_patch ? 'due_date' THEN nullif(p_patch ->> 'due_date', '') ELSE cur.due_date::text END),
    btrim(p_reason));
  RETURN public.client_setup_checklist_items_json();
END $$;

CREATE OR REPLACE FUNCTION client_setup_checklist_reset(p_reason text) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE added integer;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  added := public.client_setup_seed_checklist();
  PERFORM public.log_audit_write('client_setup_checklist_reset', 'commercial_checklist_item', 'default_steps', NULL,
    jsonb_build_object('added', added), btrim(p_reason));
  RETURN public.client_setup_checklist_items_json();
END $$;

-- ---------------------------------------------------------------- ownership and grants

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'client_setup_mig_cfg()', 'client_setup_chk_cfg()', 'client_setup_settings_json(text)',
    'admin_set_client_setup_migration(jsonb, text, integer)', 'admin_set_client_setup_checklist(jsonb, text, integer)',
    'client_setup_entities_json()', 'client_setup_fields(text)', 'client_setup_natural_key(text)',
    'client_setup_bool(text)', 'client_setup_err(text, text, text)', 'client_setup_existing_id(text, text)',
    'client_setup_row_errors(text, jsonb, jsonb, boolean)', 'client_setup_counts(uuid)',
    'client_setup_run_dto(uuid, integer, integer, text)',
    'client_setup_preview_run(text, text, text, text, jsonb, jsonb, text)',
    'client_setup_runs_json(integer, integer)', 'client_setup_run_json(uuid, integer, integer, text)',
    'client_setup_report_rows(uuid)', 'client_setup_apply_row(text, public.client_import_rows, jsonb)',
    'client_setup_apply_run(uuid, integer, text)', 'client_setup_undo_row(text, public.client_import_rows)',
    'client_setup_undo_run(uuid, text)', 'client_setup_seed_checklist()', 'client_setup_verify(text)',
    'client_setup_checklist_items_json()', 'client_setup_checklist_add(jsonb, text)',
    'client_setup_checklist_patch(uuid, jsonb, text, integer)', 'client_setup_checklist_reset(text)',
    'client_setup_notify_import(uuid)', 'client_setup_checklist_overdue_notify()'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
  -- The import-complete send is internal to the apply door; the overdue send is the daily job's door.
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.client_setup_notify_import(uuid) FROM pmis_app';
  END IF;
END $$;

-- Register the two kinds in the notification catalogue by patching notif_catalogue() in place
-- (the 9885 pattern): the VALUES shape and its ) AS t(ord, ...) anchor stay intact for the later
-- catalogue patchers (9623, 12225 and the 9xxx kinds), which run after this migration in a fresh
-- install. Ord 900/901 keep the Client Setup kinds after every existing kind.
DO $$
DECLARE def text; anchor text := E'\n  ) AS t(ord, code, category, label_en, label_ar, kind, recipients, admins_only, mandatory, immediate, email)';
BEGIN
  def := pg_get_functiondef('public.notif_catalogue()'::regprocedure);
  IF position('''client_setup_import_complete''' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '10870: notif_catalogue(): the end of the type list was not found'; END IF;
    EXECUTE replace(def, anchor, E',\n    (900, ''client_setup_import_complete'', ''system'', ''Client data import complete'', ''اكتمل استيراد بيانات العميل'', ''client_setup_import'', ARRAY[''system_admins''], true, false, false, false),\n    (901, ''client_setup_checklist_overdue'', ''system'', ''Client setup step overdue'', ''تأخرت خطوة في إعداد العميل'', ''client_setup_checklist_overdue'', ARRAY[''affected_user''], false, false, false, false)' || anchor);
  END IF;
END $$;

-- Registry, job and data-reset registration for the two settings and three tables above, so the
-- settings registry completeness check stays empty, the overdue pass is a registered job an admin
-- can switch off, and a project data reset has a decision for every new table.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO public.settings_registry
  (key, group_name, kind, default_value, owner_door, screen, description, source, updated_at, scopes, validation, editor, audit_policy, consumers) VALUES
  ('client.migration_import', 'client', 'object',
   '{"enabled": false, "allowed_entities": ["sites", "users", "companies", "document_types"], "max_rows": 5000, "max_file_mb": 10, "duplicate_policy": "skip", "allow_update_existing": false, "require_reason": true, "allow_undo": true, "default_region_code": null, "notify_on_complete": false}'::jsonb,
   'admin_set_client_setup_migration', '/settings/client-setup',
   'Client Setup migration/import of starting data (migration 10870), off by default.',
   'client setup onboarding (10870): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","allowed_entities","max_rows","max_file_mb","duplicate_policy","allow_update_existing","require_reason","allow_undo","default_region_code","notify_on_complete"]}'::jsonb,
   '{"control":"json","section":"client-setup","label_en":"Client migration/import","label_ar":"ترحيل واستيراد بيانات العميل","order":100}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup","en":"Client Setup screen","ar":"شاشة إعداد العميل"}]'::jsonb),
  ('client.commercial_checklist', 'client', 'object',
   '{"enabled": false, "require_owner": false, "require_evidence": false, "notify_overdue": false, "overdue_grace_days": 0, "allow_custom_steps": true}'::jsonb,
   'admin_set_client_setup_checklist', '/settings/client-setup',
   'Client Setup commercial checklist from sale to operation (migration 10870), off by default.',
   'client setup onboarding (10870): key seeded by this migration, declared with its seed default', now(), ARRAY['global'],
   '{"required_keys":["enabled","require_owner","require_evidence","notify_overdue","overdue_grace_days","allow_custom_steps"]}'::jsonb,
   '{"control":"json","section":"client-setup","label_en":"Commercial checklist","label_ar":"قائمة الإعداد التجاري","order":110}'::jsonb,
   '{"reason_required":true,"step_up":false,"confirm":true}'::jsonb,
   '[{"surface":"web","route":"/admin/settings/client-setup","en":"Client Setup screen","ar":"شاشة إعداد العميل"}]'::jsonb)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.job_registry (code, label_en, label_ar, cadence) VALUES
  ('client_setup_overdue', 'Client setup checklist overdue notices', 'تنبيهات تأخر خطوات إعداد العميل', 'daily')
ON CONFLICT (code) DO NOTHING;

-- Data reset (0152 pattern, patched in place): the staged import runs and rows are import data and
-- go with the imports part; the commercial checklist is client configuration and is kept.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''client_import_runs''' IN def) = 0 THEN
    IF position('(''document_export_jobs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''),' IN def) = 0
      THEN RAISE EXCEPTION 'data_reset_plan: the document_export_jobs row was not found'; END IF;
    def := replace(def, '(''document_export_jobs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''),',
      '(''document_export_jobs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''), (''client_import_rows'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''), (''client_import_runs'', ''delete'', ''imports'', ''ARRAY[''''imports'''']''),');
    EXECUTE def;
  END IF;
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''commercial_checklist_items''' IN def) = 0 THEN
    IF position('''region_aliases''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: region_aliases anchor was not found'; END IF;
    def := replace(def, '''region_aliases''', '''region_aliases'', ''commercial_checklist_items''');
    EXECUTE def;
  END IF;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
    GRANT SELECT, DELETE ON public.client_import_runs, public.client_import_rows TO pmis_reset_owner;
    GRANT SELECT, UPDATE ON public.commercial_checklist_items TO pmis_reset_owner;
  END IF;
END $$;
