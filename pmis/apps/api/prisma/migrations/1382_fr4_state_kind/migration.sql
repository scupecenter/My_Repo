-- 1382 (FR-4): one state model. A list value gains a kind - one of open, progress, waiting, done, late,
-- rejected, neutral (default neutral). Additive: a new column with a CHECK, a backfill of the shipped lists by
-- their codes, and the admin save function and the value payload accept and return the kind. No permission change.

ALTER TABLE list_values ADD COLUMN kind text NOT NULL DEFAULT 'neutral';
ALTER TABLE list_values ADD CONSTRAINT list_values_kind_check
  CHECK (kind IN ('open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral'));

-- Backfill of the shipped lists by their codes. Anything not listed keeps the default 'neutral' (every cancelled
-- value, severities, kinds, types and units are not states).
UPDATE public.list_values SET kind = 'open' WHERE catalogue_code = 'ActionStatus' AND code = 'Open';
UPDATE public.list_values SET kind = 'progress' WHERE (catalogue_code, code) IN (
  ('AdvanceState', 'approved_for_disbursement'), ('AdvanceState', 'disbursed'), ('AdvanceState', 'settlement_in_progress'),
  ('BookingState', 'reserved'), ('BookingState', 'on_trip'), ('DeliverableState', 'Submitted'),
  ('InvoiceState', 'UnderReview'), ('SiteStatus', 'in_progress'), ('EquipmentStatus', 'InUse'));
UPDATE public.list_values SET kind = 'waiting' WHERE (catalogue_code, code) IN (
  ('AdvanceState', 'requested'), ('BookingState', 'requested'), ('BookingState', 'waiting_vehicle'),
  ('DeliverableState', 'Planned'), ('EquipmentStatus', 'UnderRepair'), ('InvoiceState', 'Received'),
  ('SiteStatus', 'not_started'), ('SiteStatus', 'on_hold'), ('WarrantyClaim', 'Raised'), ('CompletionStatus', 'Pending'));
UPDATE public.list_values SET kind = 'done' WHERE (catalogue_code, code) IN (
  ('ActionStatus', 'Done'), ('AdvanceState', 'settled'), ('AdvanceState', 'closed'), ('BookingState', 'returned'),
  ('DeliverableState', 'Accepted'), ('InvoiceState', 'Approved'), ('InvoiceState', 'Paid'),
  ('SiteStatus', 'completed'), ('VehicleStatus', 'available'), ('WarrantyClaim', 'Accepted'), ('WarrantyClaim', 'Resolved'),
  ('CompletionStatus', 'Done'));
UPDATE public.list_values SET kind = 'late' WHERE (catalogue_code, code) IN (
  ('InvoiceState', 'Disputed'), ('VehicleStatus', 'out_of_service'));
UPDATE public.list_values SET kind = 'rejected' WHERE (catalogue_code, code) IN (
  ('DeliverableState', 'Rejected'), ('WarrantyClaim', 'Rejected'));

-- The value payload gains the kind.
CREATE OR REPLACE FUNCTION list_value_json(v public.list_values) RETURNS jsonb
LANGUAGE sql STABLE SET search_path = pg_catalog, public AS $$
  SELECT jsonb_build_object('id', v.id, 'code', v.code, 'label_en', v.label_en, 'label_ar', v.label_ar, 'aliases', to_jsonb(v.aliases), 'groups', to_jsonb(v.groups),
    'sort_order', v.sort_order, 'is_active', v.is_active, 'version', v.version, 'colour', v.colour, 'is_default', v.is_default,
    'parent_value_id', v.parent_value_id, 'parent_code', (SELECT p.code FROM public.list_values p WHERE p.id = v.parent_value_id),
    'deactivate_reason', v.deactivate_reason, 'deactivated_at', v.deactivated_at, 'kind', v.kind)
$$;

-- The admin save accepts the kind (validated above against the same closed set as the CHECK).

CREATE OR REPLACE FUNCTION admin_save_list_value(p_catalogue text, p_id uuid, p_patch jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cat public.list_catalogues%ROWTYPE; v public.list_values%ROWTYPE; old_v public.list_values%ROWTYPE; k text; t text; errs jsonb := '[]'::jsonb; actor uuid := public.app_actor();
  tokens text[]; v_aliases text[]; v_groups text[]; v_parent uuid; ok_type boolean := true; day date;
BEGIN
  PERFORM public.calc_require_admin('fields', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cat FROM public.list_catalogues WHERE code = p_catalogue FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The list does not exist.')); END IF;
  -- Q292: the values of TeamSpecialization come from the table of Settings, team specialization / scope match (team_specializations): never edited here
  IF cat.code = 'TeamSpecialization' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object(
      'detail', 'The team specializations are managed in Settings, Team specialization / scope match. This list mirrors that table, so its values cannot be edited here.',
      'errors', public.reg_err_item('/', 'managed_elsewhere', 'The team specializations are managed in Settings, Team specialization / scope match; this list mirrors that table and is never edited on its own.')));
  END IF;
  IF p_patch IS NULL OR jsonb_typeof(p_patch) <> 'object' THEN p_patch := '{}'::jsonb; END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF k NOT IN ('code', 'label_en', 'label_ar', 'aliases', 'groups', 'sort_order', 'is_active', 'colour', 'is_default', 'parent_code', 'kind') THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'This key cannot be set.'); END IF;
  END LOOP;
  IF p_id IS NOT NULL AND p_patch ? 'code' THEN errs := errs || public.reg_err_item('/code', 'field_read_only', 'The code of a value never changes: deactivate it and add a new value.'); END IF;
  IF p_id IS NULL AND (p_patch ->> 'code' IS NULL OR char_length(p_patch ->> 'code') NOT BETWEEN 1 AND 80 OR p_patch ->> 'code' <> btrim(p_patch ->> 'code') OR p_patch ->> 'code' ~ '[[:cntrl:];]') THEN
    errs := errs || public.reg_err_item('/code', 'invalid', 'A code of 1 to 80 characters, without outer spaces or ";".');
  END IF;
  IF p_patch ? 'label_en' AND char_length(btrim(coalesce(p_patch ->> 'label_en', ''))) NOT BETWEEN 1 AND 200 THEN errs := errs || public.reg_err_item('/label_en', 'invalid', 'A label of 1 to 200 characters.'); END IF;
  IF p_patch ? 'aliases' AND (jsonb_typeof(p_patch -> 'aliases') <> 'array' OR jsonb_array_length(p_patch -> 'aliases') > 20
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_patch -> 'aliases') a WHERE jsonb_typeof(a) <> 'string' OR char_length(btrim(a #>> '{}')) NOT BETWEEN 1 AND 80)) THEN
    errs := errs || public.reg_err_item('/aliases', 'invalid', 'Up to 20 texts of 1 to 80 characters.');
  END IF;
  IF p_patch ? 'groups' AND (jsonb_typeof(p_patch -> 'groups') <> 'array' OR jsonb_array_length(p_patch -> 'groups') > 10
      OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_patch -> 'groups') a WHERE jsonb_typeof(a) <> 'string' OR (a #>> '{}') !~ '^[A-Za-z][A-Za-z0-9_ -]{0,30}$')) THEN
    errs := errs || public.reg_err_item('/groups', 'invalid', 'Up to 10 group codes (letters, digits, space, - and _).');
  END IF;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order')::numeric NOT BETWEEN 0 AND 100000) THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number from 0 to 100000.'); END IF;
  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'is_default' AND jsonb_typeof(p_patch -> 'is_default') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_default', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'colour' AND jsonb_typeof(p_patch -> 'colour') <> 'null' AND (jsonb_typeof(p_patch -> 'colour') <> 'string' OR (p_patch ->> 'colour') !~ '^#[0-9A-Fa-f]{6}$') THEN
    errs := errs || public.reg_err_item('/colour', 'invalid', 'A colour as #RRGGBB.');
  END IF;
  IF p_patch ? 'kind' AND (jsonb_typeof(p_patch -> 'kind') <> 'string' OR (p_patch ->> 'kind') NOT IN ('open', 'progress', 'waiting', 'done', 'late', 'rejected', 'neutral')) THEN
    errs := errs || public.reg_err_item('/kind', 'invalid', 'One of: open, progress, waiting, done, late, rejected, neutral.');
  END IF;
  IF p_patch ? 'parent_code' AND cat.parent_catalogue IS NULL AND jsonb_typeof(p_patch -> 'parent_code') <> 'null' THEN
    errs := errs || public.reg_err_item('/parent_code', 'not_dependent', 'This list does not depend on another list.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;

  -- a dependent list: each value names a value of its parent list, and that value is active
  IF cat.parent_catalogue IS NOT NULL AND (p_id IS NULL OR p_patch ? 'parent_code') THEN
    IF nullif(p_patch ->> 'parent_code', '') IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_code', 'required', 'A dependent value needs a value of the parent list.')));
    END IF;
    SELECT x.id INTO v_parent FROM public.list_values x WHERE x.catalogue_code = cat.parent_catalogue AND x.code = p_patch ->> 'parent_code';
    IF v_parent IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_code', 'unknown_value', 'The value of the parent list does not exist.')));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM public.list_values x WHERE x.id = v_parent AND x.is_active) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/parent_code', 'parent_inactive', 'The value of the parent list is deactivated.')));
    END IF;
  END IF;

  IF p_patch ? 'aliases' THEN SELECT coalesce(array_agg(DISTINCT btrim(a)), ARRAY[]::text[]) INTO v_aliases FROM jsonb_array_elements_text(p_patch -> 'aliases') a; END IF;
  IF p_patch ? 'groups' THEN SELECT coalesce(array_agg(DISTINCT a ORDER BY a), ARRAY[]::text[]) INTO v_groups FROM jsonb_array_elements_text(p_patch -> 'groups') a; END IF;

  IF p_id IS NULL THEN
    -- the value must fit the type of its list: a person, a site or a vendor is an entry of the registry
    IF cat.value_type = 'number' THEN ok_type := p_patch ->> 'code' ~ '^-?[0-9]+(\.[0-9]+)?$';
    ELSIF cat.value_type = 'date' THEN
      ok_type := p_patch ->> 'code' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
      IF ok_type THEN
        BEGIN day := (p_patch ->> 'code')::date; EXCEPTION WHEN others THEN ok_type := false; END;
      END IF;
    ELSIF cat.value_type = 'person' THEN ok_type := EXISTS (SELECT 1 FROM public.users u WHERE u.employee_id = p_patch ->> 'code' AND u.deleted_at IS NULL);
    ELSIF cat.value_type = 'site' THEN ok_type := EXISTS (SELECT 1 FROM public.sites s WHERE s.site_code = p_patch ->> 'code');
    ELSIF cat.value_type = 'vendor' THEN ok_type := EXISTS (SELECT 1 FROM public.external_parties e WHERE e.name = p_patch ->> 'code' AND e.is_active);
    END IF;
    IF NOT ok_type THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/code', 'wrong_type',
        'This value does not fit the type of the list (' || cat.value_type || '): ' ||
        CASE cat.value_type WHEN 'number' THEN 'a number' WHEN 'date' THEN 'a date as YYYY-MM-DD' WHEN 'person' THEN 'an employee ID of a user'
          WHEN 'site' THEN 'a site code' WHEN 'vendor' THEN 'the name of an active external party' ELSE 'text' END || '.')));
    END IF;
    INSERT INTO public.list_values (catalogue_code, code, label_en, label_ar, aliases, groups, sort_order, is_active, colour, parent_value_id, is_default, kind, updated_by)
    VALUES (cat.code, p_patch ->> 'code', coalesce(btrim(p_patch ->> 'label_en'), p_patch ->> 'code'), nullif(btrim(p_patch ->> 'label_ar'), ''), coalesce(v_aliases, ARRAY[]::text[]),
            coalesce(v_groups, ARRAY[]::text[]), coalesce((p_patch ->> 'sort_order')::int, (SELECT coalesce(max(x.sort_order), 0) + 10 FROM public.list_values x WHERE x.catalogue_code = cat.code)),
            coalesce((p_patch ->> 'is_active')::boolean, true), nullif(p_patch ->> 'colour', ''), v_parent, false, coalesce(p_patch ->> 'kind', 'neutral'), actor)
    ON CONFLICT (catalogue_code, code) DO NOTHING
    RETURNING * INTO v;
    IF v.id IS NULL THEN PERFORM public.wf_err('duplicate', jsonb_build_object('detail', 'This list has a value with this code already.')); END IF;
    IF coalesce((p_patch ->> 'is_default')::boolean, false) THEN
      IF NOT v.is_active THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/is_default', 'inactive', 'A deactivated value cannot be the default.'))); END IF;
      UPDATE public.list_values SET is_default = false, version = version + 1 WHERE catalogue_code = cat.code AND is_default;
      UPDATE public.list_values SET is_default = true, version = version + 1 WHERE id = v.id RETURNING * INTO v;
    END IF;
  ELSE
    SELECT * INTO old_v FROM public.list_values WHERE id = p_id AND catalogue_code = cat.code FOR UPDATE;
    IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The value does not exist in this list.')); END IF;
    IF p_version IS NOT NULL AND p_version <> old_v.version THEN PERFORM public.wf_err('precondition_failed', jsonb_build_object('detail', 'The value changed since you read it. Reload and try again.')); END IF;
    IF p_patch = '{}'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'required', 'Change at least one field.'))); END IF;
    -- a critical list never loses its last active value (that would block every approval of the registers that use it)
    IF cat.critical AND old_v.is_active AND (p_patch ->> 'is_active') = 'false'
       AND NOT EXISTS (SELECT 1 FROM public.list_values x WHERE x.catalogue_code = cat.code AND x.is_active AND x.id <> old_v.id) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/is_active', 'last_active_value', 'A critical list keeps at least one active value.')));
    END IF;
    -- deactivating: the default moves first, and a value that active dependent values use stays active
    IF old_v.is_active AND (p_patch ->> 'is_active') = 'false' THEN
      IF old_v.is_default THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/is_active', 'is_default', 'The default value cannot be deactivated: choose another default first.')));
      END IF;
      IF EXISTS (SELECT 1 FROM public.list_values d WHERE d.parent_value_id = old_v.id AND d.is_active) THEN
        PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/is_active', 'has_dependents', 'Values of a dependent list use this value: deactivate them first.')));
      END IF;
    END IF;
    IF (p_patch ->> 'is_default') = 'true' AND NOT coalesce((p_patch ->> 'is_active')::boolean, old_v.is_active) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/is_default', 'inactive', 'A deactivated value cannot be the default.')));
    END IF;
    IF (p_patch ->> 'is_default') = 'true' THEN
      UPDATE public.list_values SET is_default = false, version = version + 1 WHERE catalogue_code = cat.code AND is_default AND id <> old_v.id;
    END IF;
    UPDATE public.list_values SET
      label_en = coalesce(btrim(p_patch ->> 'label_en'), label_en),
      label_ar = CASE WHEN p_patch ? 'label_ar' THEN nullif(btrim(p_patch ->> 'label_ar'), '') ELSE label_ar END,
      aliases = coalesce(v_aliases, list_values.aliases),
      groups = coalesce(v_groups, list_values.groups),
      sort_order = coalesce((p_patch ->> 'sort_order')::int, sort_order),
      is_active = coalesce((p_patch ->> 'is_active')::boolean, is_active),
      colour = CASE WHEN p_patch ? 'colour' THEN nullif(p_patch ->> 'colour', '') ELSE colour END,
      kind = coalesce(p_patch ->> 'kind', kind),
      parent_value_id = CASE WHEN p_patch ? 'parent_code' THEN v_parent ELSE parent_value_id END,
      is_default = CASE WHEN p_patch ? 'is_default' THEN (p_patch ->> 'is_default')::boolean AND coalesce((p_patch ->> 'is_active')::boolean, is_active) ELSE is_default END,
      deactivate_reason = CASE WHEN (p_patch ->> 'is_active') = 'false' AND old_v.is_active THEN p_reason
                               WHEN (p_patch ->> 'is_active') = 'true' THEN NULL ELSE deactivate_reason END,
      deactivated_at = CASE WHEN (p_patch ->> 'is_active') = 'false' AND old_v.is_active THEN now()
                            WHEN (p_patch ->> 'is_active') = 'true' THEN NULL ELSE deactivated_at END,
      deactivated_by = CASE WHEN (p_patch ->> 'is_active') = 'false' AND old_v.is_active THEN actor
                            WHEN (p_patch ->> 'is_active') = 'true' THEN NULL ELSE deactivated_by END,
      version = version + 1, updated_at = now(), updated_by = actor
    WHERE id = p_id RETURNING * INTO v;
  END IF;

  -- a code, a label or an alias names one value only (ignoring case), so a typed text never means two values
  tokens := ARRAY[lower(v.code), lower(v.label_en)] || CASE WHEN v.label_ar IS NOT NULL THEN ARRAY[lower(v.label_ar)] ELSE ARRAY[]::text[] END
            || (SELECT coalesce(array_agg(lower(a)), ARRAY[]::text[]) FROM unnest(v.aliases) a);
  FOREACH t IN ARRAY tokens LOOP
    IF EXISTS (SELECT 1 FROM public.list_values x WHERE x.catalogue_code = cat.code AND x.id <> v.id
               AND (lower(x.code) = t OR lower(x.label_en) = t OR lower(coalesce(x.label_ar, '')) = t OR EXISTS (SELECT 1 FROM unnest(x.aliases) a WHERE lower(a) = t))) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item(CASE WHEN p_patch ? 'aliases' THEN '/aliases' ELSE '/label_en' END, 'duplicate',
        'Another value of this list already uses "' || t || '" as its code, label or alias.')));
    END IF;
  END LOOP;

  PERFORM public.list_refresh_fields(cat.code);
  UPDATE public.list_catalogues SET version = version + 1, updated_at = now(), updated_by = actor WHERE code = cat.code;
  PERFORM public.log_audit_write(CASE WHEN p_id IS NULL THEN 'list_value_create' WHEN old_v.is_active AND NOT v.is_active THEN 'list_value_deactivate' ELSE 'list_value_update' END,
    'list_catalogue', cat.code || ':' || v.code, CASE WHEN p_id IS NULL THEN NULL ELSE public.list_value_json(old_v) END, public.list_value_json(v), p_reason);
  RETURN jsonb_build_object('id', v.id, 'version', v.version);
END $$;
