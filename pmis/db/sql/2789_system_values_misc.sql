-- 2789_system_values_misc (contract 0.15.2789, SETTINGS-GAP D): group `misc` of the System values screen (builds on 2785, 2787 and 2788).
-- Mirror: apps/api/prisma/migrations/2789_system_values_misc/migration.sql (kept identical).
--
-- Two more keys the database reads and no screen edited:
--   dashboard.health_approved_factors: the health index factors the owner approved (codes D, I, P, B, S, F; default D and I). The other factors carry a draft label on the dashboard.
--   warehouse.central_name: the warehouse name printed on the CW DN and RN forms (1 to 80 characters, default "Central Warehouse").
-- Not rebuilt: access_request.texts (already edited in Settings > Access), qc.exif_tolerance_hours and documents.new_version_inherit (Settings > Documents).
-- Adds the kind `text` to the writer (a trimmed text, no control characters) and replaces the catalogue with the earlier eleven rows plus these two.
-- Function bodies only: no table, no RLS change, no role, no permission key, no new grant.

CREATE OR REPLACE FUNCTION system_values_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public AS $$
  SELECT '[
    {"group": "timing", "key": "invitations.expiry_hours", "kind": "int", "min": 1, "max": 720, "default": 72},
    {"group": "timing", "key": "drafts.retention_days", "kind": "int", "min": 1, "max": 365, "default": 30},
    {"group": "timing", "key": "dashboard.snapshot_catchup_days", "kind": "int", "min": 1, "max": 31, "default": 7},
    {"group": "timing", "key": "mail.retry_minutes", "kind": "int_list", "min": 1, "max": 1440, "min_items": 1, "max_items": 10, "default": [1, 5, 15, 60, 240]},
    {"group": "calc", "key": "calc.baseline_include_d1", "kind": "bool", "default": true},
    {"group": "calc", "key": "calc.rfi_not_before_gate", "kind": "bool", "default": true},
    {"group": "calc", "key": "calc.milestone_ge_gate", "kind": "text_list", "pattern": "^MS([1-9]|[1-9][0-9])$", "min_items": 0, "max_items": 40, "default": []},
    {"group": "calc", "key": "calc.milestone_manual", "kind": "text_list", "pattern": "^MS([1-9]|[1-9][0-9])$", "min_items": 0, "max_items": 40, "default": ["MS4"]},
    {"group": "calc", "key": "calc.gate_lock_exempt_tasks", "kind": "text_list", "pattern": "^[A-Z][A-Z0-9]{0,9}[*]?$", "min_items": 0, "max_items": 40, "default": ["C1", "C2", "C3", "C4", "D1", "B14", "B15", "D18", "E2", "E3"]},
    {"group": "logs", "key": "logs.field_changes.ignore_actions", "kind": "text_list", "pattern": "^[%]?[a-z0-9_.]{2,58}[%]?$", "min_items": 0, "max_items": 100, "default": ["%.read", "%download%", "%export%", "%integrity%", "local_sign_in%", "%_locked"]},
    {"group": "logs", "key": "logs.field_changes.ignore_keys", "kind": "text_list", "pattern": "^[*]?[a-z0-9_.]{2,58}[*]?$", "min_items": 0, "max_items": 100, "default": ["version", "version_no", "updated_at", "created_at", "changed_at", "etag", "hash", "prev_hash", "*_hash", "via", "batch_id", "batch_row_id", "level_round", "path_frozen"]},
    {"group": "misc", "key": "dashboard.health_approved_factors", "kind": "text_list", "pattern": "^[DIPBSF]$", "min_items": 0, "max_items": 6, "default": ["D", "I"]},
    {"group": "misc", "key": "warehouse.central_name", "kind": "text", "min_len": 1, "max_len": 80, "default": "Central Warehouse"}
  ]'::jsonb
$$;

CREATE OR REPLACE FUNCTION system_values_json(p_group text) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE c jsonb; items jsonb := '[]'::jsonb; s record; v int; u record; last_at timestamptz; last_by uuid;
BEGIN
  FOR c IN SELECT e FROM jsonb_array_elements(public.system_values_catalogue()) e WHERE e ->> 'group' = p_group LOOP
    SELECT value, updated_at, updated_by INTO s FROM public.settings WHERE key = c ->> 'key';
    items := items || jsonb_build_array((c - 'group') || jsonb_build_object(
      'value', coalesce(s.value, c -> 'default'),
      'is_set', (s.updated_by IS NOT NULL)));
    IF s.updated_by IS NOT NULL AND (last_at IS NULL OR s.updated_at > last_at) THEN last_at := s.updated_at; last_by := s.updated_by; END IF;
  END LOOP;
  IF jsonb_array_length(items) = 0 THEN PERFORM public.wf_err('not_found'); END IF;
  RETURN jsonb_build_object('group', p_group, 'items', items,
    'version', CASE WHEN last_at IS NULL THEN 0 ELSE floor(extract(epoch FROM last_at))::int END,
    'updated_at', last_at, 'updated_by', last_by);
END
$$;

CREATE OR REPLACE FUNCTION admin_save_system_values(p_group text, p_values jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; k text; c jsonb; x jsonb; i int; before jsonb := '{}'::jsonb; after jsonb := '{}'::jsonb; prev jsonb; n int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  cur := public.system_values_json(p_group);
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF p_values IS NULL OR jsonb_typeof(p_values) <> 'object' OR p_values = '{}'::jsonb THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/values', 'invalid', 'An object with at least one key.') || '[]'::jsonb));
  END IF;
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    SELECT e INTO c FROM jsonb_array_elements(cur -> 'items') e WHERE e ->> 'key' = k;
    IF c IS NULL THEN
      errs := errs || public.reg_err_item('/values/' || k, 'unknown_key', 'Not a key of this group.');
      CONTINUE;
    END IF;
    x := p_values -> k;
    IF c ->> 'kind' = 'int' THEN
      IF jsonb_typeof(x) <> 'number' OR (x #>> '{}') !~ '^[0-9]+$' OR (x #>> '{}')::numeric NOT BETWEEN (c ->> 'min')::numeric AND (c ->> 'max')::numeric THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A whole number from ' || (c ->> 'min') || ' to ' || (c ->> 'max') || '.');
      END IF;
    ELSIF c ->> 'kind' = 'int_list' THEN
      IF jsonb_typeof(x) <> 'array' OR jsonb_array_length(x) NOT BETWEEN (c ->> 'min_items')::int AND (c ->> 'max_items')::int THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A list of ' || (c ->> 'min_items') || ' to ' || (c ->> 'max_items') || ' whole numbers.');
      ELSE
        FOR i IN 0 .. jsonb_array_length(x) - 1 LOOP
          IF jsonb_typeof(x -> i) <> 'number' OR ((x -> i) #>> '{}') !~ '^[0-9]+$' OR ((x -> i) #>> '{}')::numeric NOT BETWEEN (c ->> 'min')::numeric AND (c ->> 'max')::numeric THEN
            errs := errs || public.reg_err_item('/values/' || k || '/' || i, 'invalid', 'A whole number from ' || (c ->> 'min') || ' to ' || (c ->> 'max') || '.');
          END IF;
        END LOOP;
      END IF;
    ELSIF c ->> 'kind' = 'text_list' THEN
      IF jsonb_typeof(x) <> 'array' OR jsonb_array_length(x) NOT BETWEEN (c ->> 'min_items')::int AND (c ->> 'max_items')::int THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A list of at most ' || (c ->> 'max_items') || ' codes.');
      ELSE
        FOR i IN 0 .. jsonb_array_length(x) - 1 LOOP
          IF jsonb_typeof(x -> i) <> 'string' OR ((x -> i) #>> '{}') !~ (c ->> 'pattern') THEN
            errs := errs || public.reg_err_item('/values/' || k || '/' || i, 'invalid', 'Not a code of the expected shape.');
          ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(x) WITH ORDINALITY t(e, n) WHERE t.e = x -> i AND t.n < i + 1) THEN
            errs := errs || public.reg_err_item('/values/' || k || '/' || i, 'duplicate', 'This code is listed twice.');
          END IF;
        END LOOP;
      END IF;
    ELSIF c ->> 'kind' = 'text' THEN
      IF jsonb_typeof(x) <> 'string' OR char_length(btrim(x #>> '{}')) NOT BETWEEN (c ->> 'min_len')::int AND (c ->> 'max_len')::int OR (x #>> '{}') ~ '[[:cntrl:]]' THEN
        errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'A text of ' || (c ->> 'min_len') || ' to ' || (c ->> 'max_len') || ' characters, no control characters.');
      END IF;
    ELSIF c ->> 'kind' = 'bool' THEN
      IF jsonb_typeof(x) <> 'boolean' THEN errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'true or false.'); END IF;
    ELSE
      errs := errs || public.reg_err_item('/values/' || k, 'invalid', 'Not editable here.');
    END IF;
  END LOOP;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  FOR k IN SELECT jsonb_object_keys(p_values) LOOP
    SELECT e INTO c FROM jsonb_array_elements(cur -> 'items') e WHERE e ->> 'key' = k;
    prev := c -> 'value';
    before := before || jsonb_build_object(k, prev);
    after := after || jsonb_build_object(k, CASE WHEN c ->> 'kind' = 'text' THEN to_jsonb(btrim(p_values ->> k)) ELSE p_values -> k END);
    INSERT INTO public.settings (key, value, description, updated_by, updated_at)
    VALUES (k, CASE WHEN c ->> 'kind' = 'text' THEN to_jsonb(btrim(p_values ->> k)) ELSE p_values -> k END, 'SETTINGS-GAP: edited in Settings > System values.', public.app_actor(), clock_timestamp())
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  END LOOP;
  PERFORM public.log_audit_write('system_values_update', 'setting', p_group, before, after, btrim(p_reason));
  RETURN public.system_values_json(p_group);
END
$$;
