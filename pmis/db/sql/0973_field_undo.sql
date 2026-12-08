-- 0973 (R3-7 / E7): "Undo last change" for one field of a register record, from the audit log, within a limited time window.
-- Additive: one setting and six functions. No table, column, permission or stored row changes. The undo itself is a normal record edit made by the API (same save path as the
-- bulk-edit undo: version check, rights, locks, field rules, audit), so it is itself audited and can be undone in turn within the window.
-- SETTING. `registers.field_undo` = {"window_minutes": 30}: how long after a change its field can be undone (1 to 1440). Read by every signed-in user, changed in Settings by a System Admin
-- or a `settings` delegate for all regions, with a reason and If-Match, audited.
-- READER. reg_field_last_changes(record): for each field of the record changed inside the window, the latest change from audit_field_changes (old value, new value, time).
-- pmis_app reads the audit tables only through functions; this one returns only the record asked for and needs a signed-in actor (the API checks the right to see the record first).

INSERT INTO settings (key, value, description, updated_at)
VALUES ('registers.field_undo', '{"window_minutes": 30}'::jsonb, '0973: minutes after a change in which one field of a register record can be undone.', now())
ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION reg_field_undo_policy_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE; m integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'registers.field_undo';
  m := CASE WHEN jsonb_typeof(s.value -> 'window_minutes') = 'number' AND (s.value ->> 'window_minutes') ~ '^[0-9]{1,4}$' THEN (s.value ->> 'window_minutes')::integer ELSE 30 END;
  m := least(greatest(m, 1), 1440);
  RETURN jsonb_build_object('window_minutes', m, 'updated_at', s.updated_at, 'updated_by', s.updated_by, 'version', public.settings_etag('registers.field_undo'),
    'can_edit', (public.app_actor_is_admin('settings', 'edit') AND public.app_actor_region_filter('settings', 'edit') IS NULL));
END $$;

CREATE OR REPLACE FUNCTION admin_set_reg_field_undo_policy(p_window integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb;
BEGIN
  PERFORM public.calc_require_admin('settings', true);
  PERFORM public.calc_require_reason(p_reason);
  IF p_window IS NULL OR p_window < 1 OR p_window > 1440 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/window_minutes', 'invalid', 'A whole number of minutes from 1 to 1440.')));
  END IF;
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('registers.field_undo', '{"window_minutes": 30}'::jsonb, '0973: minutes after a change in which one field of a register record can be undone.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'registers.field_undo' FOR UPDATE;
  cur := public.reg_field_undo_policy_json();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (cur ->> 'window_minutes')::integer = p_window THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'This value is already set.'));
  END IF;
  UPDATE public.settings SET value = jsonb_build_object('window_minutes', p_window), updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'registers.field_undo';
  res := public.reg_field_undo_policy_json();
  PERFORM public.log_audit_write('reg_field_undo_policy_update', 'setting', 'registers.field_undo', jsonb_build_object('window_minutes', cur -> 'window_minutes'), jsonb_build_object('window_minutes', res -> 'window_minutes'), btrim(p_reason));
  RETURN res;
END $$;

-- The latest change of each field of one record inside the window: [{field, old_value, new_value, at, expires_at}].
CREATE OR REPLACE FUNCTION reg_field_last_changes(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  w := (public.reg_field_undo_policy_json() ->> 'window_minutes')::integer;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('field', q.field, 'old_value', q.old_value, 'new_value', q.new_value, 'at', q.at, 'expires_at', q.at + make_interval(mins => w)) ORDER BY q.field)
    FROM (SELECT DISTINCT ON (f.field) f.field, f.old_value, f.new_value, f.at
            FROM public.audit_field_changes f
           WHERE f.entity_type = 'register_record' AND f.record_id = p_record::text AND f.at >= clock_timestamp() - make_interval(mins => w)
           ORDER BY f.field, f.at DESC, f.id DESC) q), '[]'::jsonb);
END $$;

-- The same for a page of records (the Grid view of a register list): [{record_id, field, old_value, new_value, at, expires_at}], at most 500 ids, the latest change per record and field inside the window.
-- The API passes only ids the caller may see (same visibility as the list).
CREATE OR REPLACE FUNCTION reg_field_last_changes_many(p_records uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_records IS NULL OR cardinality(p_records) = 0 THEN RETURN '[]'::jsonb; END IF;
  IF cardinality(p_records) > 500 THEN RAISE EXCEPTION 'at most 500 records' USING ERRCODE = 'invalid_parameter_value'; END IF;
  w := (public.reg_field_undo_policy_json() ->> 'window_minutes')::integer;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('record_id', q.record_id, 'field', q.field, 'old_value', q.old_value, 'new_value', q.new_value, 'at', q.at, 'expires_at', q.at + make_interval(mins => w)) ORDER BY q.record_id, q.field)
    FROM (SELECT DISTINCT ON (f.record_id, f.field) f.record_id, f.field, f.old_value, f.new_value, f.at
            FROM public.audit_field_changes f
           WHERE f.entity_type = 'register_record' AND f.record_id = ANY (SELECT x::text FROM unnest(p_records) x) AND f.at >= clock_timestamp() - make_interval(mins => w)
           ORDER BY f.record_id, f.field, f.at DESC, f.id DESC) q), '[]'::jsonb);
END $$;

-- Step 2 (sites): the same reader for the custom fields of ONE site (audit rows of entity type site, the field code as written by the site save).
CREATE OR REPLACE FUNCTION site_field_last_changes(p_site uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  w := (public.reg_field_undo_policy_json() ->> 'window_minutes')::integer;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('field', q.field, 'old_value', q.old_value, 'new_value', q.new_value, 'at', q.at, 'expires_at', q.at + make_interval(mins => w)) ORDER BY q.field)
    FROM (SELECT DISTINCT ON (f.field) f.field, f.old_value, f.new_value, f.at
            FROM public.audit_field_changes f
           WHERE f.entity_type = 'site' AND f.entity_id = p_site::text AND f.at >= clock_timestamp() - make_interval(mins => w)
           ORDER BY f.field, f.at DESC, f.id DESC) q), '[]'::jsonb);
END $$;

-- Step 3 (tasks): the same reader for the entry fields of ONE task (the three dates and the values of the entry; audit rows of entity type task).
CREATE OR REPLACE FUNCTION task_field_last_changes(p_task uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  w := (public.reg_field_undo_policy_json() ->> 'window_minutes')::integer;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('field', q.field, 'old_value', q.old_value, 'new_value', q.new_value, 'at', q.at, 'expires_at', q.at + make_interval(mins => w)) ORDER BY q.field)
    FROM (SELECT DISTINCT ON (f.field) f.field, f.old_value, f.new_value, f.at
            FROM public.audit_field_changes f
           WHERE f.entity_type = 'task' AND f.action = 'task_entry_update' AND f.entity_id = p_task::text AND f.at >= clock_timestamp() - make_interval(mins => w)
           ORDER BY f.field, f.at DESC, f.id DESC) q), '[]'::jsonb);
END $$;

-- Step 4 (company documents): the same reader for the entry fields of ONE company document (audit rows of entity type company_document; downloads write no field changes).
CREATE OR REPLACE FUNCTION doc_field_last_changes(p_doc uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE w integer;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  w := (public.reg_field_undo_policy_json() ->> 'window_minutes')::integer;
  RETURN coalesce((
    SELECT jsonb_agg(jsonb_build_object('field', q.field, 'old_value', q.old_value, 'new_value', q.new_value, 'at', q.at, 'expires_at', q.at + make_interval(mins => w)) ORDER BY q.field)
    FROM (SELECT DISTINCT ON (f.field) f.field, f.old_value, f.new_value, f.at
            FROM public.audit_field_changes f
           WHERE f.entity_type = 'company_document' AND f.entity_id = p_doc::text AND f.at >= clock_timestamp() - make_interval(mins => w)
           ORDER BY f.field, f.at DESC, f.id DESC) q), '[]'::jsonb);
END $$;

DROP TRIGGER IF EXISTS b_settings_reg_undo ON settings;
DROP TRIGGER IF EXISTS b_settings_reg_undo_update ON settings;
DROP TRIGGER IF EXISTS b_settings_reg_undo_delete ON settings;
CREATE TRIGGER b_settings_reg_undo BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.field_undo') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reg_undo_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.field_undo' OR NEW.key = 'registers.field_undo') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_reg_undo_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.field_undo') EXECUTE FUNCTION settings_guarded_keys();

GRANT SELECT, INSERT, UPDATE ON settings TO pmis_definer;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_field_undo_policy_json()', 'admin_set_reg_field_undo_policy(integer, text, integer)', 'reg_field_last_changes(uuid)', 'reg_field_last_changes_many(uuid[])', 'site_field_last_changes(uuid)', 'task_field_last_changes(uuid)', 'doc_field_last_changes(uuid)'] LOOP
    EXECUTE 'ALTER FUNCTION ' || f || ' OWNER TO pmis_definer';
    EXECUTE 'REVOKE ALL ON FUNCTION ' || f || ' FROM PUBLIC';
    EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_definer';
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN EXECUTE 'GRANT EXECUTE ON FUNCTION ' || f || ' TO pmis_app'; END IF;
  END LOOP;
END $$;
