-- Typed record relations, stage 1 (records review 2026-12-05, gap I-3; docs/specs/i3-typed-relations-dependencies.md, docs/plans/2026-12-05-record-relations.md).
-- Declared links (register_links) hold one id in a field and have no type. This adds a separate, typed, many-to-many relation between two register records:
-- blocks, duplicates, relates (the list of types is a catalogue edited in Settings > Registers > Relation types, stored in settings 'registers.relation_types').
-- A relation never changes a record: it informs. No grant, role or permission key changes.
--   * record_relations: one row per (from record, to record, type), on the entity ids (it follows the record through its versions). No self relation.
--   * record_relations_of(register, entity): both directions; the other end is listed only when the caller holds the view right of its register in its region.
--   * record_relation_add(...): needs the edit right on the from record (reg_require_grant), the view right on the to record, the same site, and refuses a
--     cycle of `blocks`. record_relation_remove(id): the same edit right. Both write an audit row.
-- Additive. SAFE TO REPEAT. Mirror: apps/api/prisma/migrations/202701021217_record_relations/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS record_relations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_register  text NOT NULL REFERENCES register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  from_entity    uuid NOT NULL,
  to_register    text NOT NULL REFERENCES register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  to_entity      uuid NOT NULL,
  relation_type  text NOT NULL,
  created_by     uuid REFERENCES users(id),
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (from_entity <> to_entity),
  UNIQUE (from_entity, to_entity, relation_type)
);
CREATE INDEX IF NOT EXISTS record_relations_to ON record_relations (to_entity);

ALTER TABLE record_relations ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_relations FORCE ROW LEVEL SECURITY;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE tablename = 'record_relations' AND policyname = 'rls_seed_write') THEN
    CREATE POLICY rls_seed_write ON record_relations FOR ALL TO sham_app, pmis_app
  USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;

-- The catalogue of relation types: settings key 'registers.relation_types' = {version, types:[{key,label_en,label_ar,inverse_label_en,inverse_label_ar,blocking,active}]}.
-- `blocking` types drive the loop check and the blocked_by_open warning. The three seeded types cannot be removed; a type that a relation uses cannot be removed
-- (switch it off instead: it then cannot be added, and the relations it already has stay).
INSERT INTO settings (key, value, description, updated_by, updated_at) VALUES ('registers.relation_types', jsonb_build_object('version', 0, 'types', jsonb_build_array(
  jsonb_build_object('key', 'blocks', 'label_en', 'Blocks', 'label_ar', 'يعطّل', 'inverse_label_en', 'Blocked by', 'inverse_label_ar', 'معطَّل بواسطة', 'blocking', true, 'active', true),
  jsonb_build_object('key', 'duplicates', 'label_en', 'Duplicates', 'label_ar', 'مكرر لـ', 'inverse_label_en', 'Duplicated by', 'inverse_label_ar', 'مكرَّر بواسطة', 'blocking', false, 'active', true),
  jsonb_build_object('key', 'relates', 'label_en', 'Relates to', 'label_ar', 'مرتبط بـ', 'inverse_label_en', 'Related from', 'inverse_label_ar', 'مرتبط من', 'blocking', false, 'active', true))),
  'Typed relations between register records: the list of types (migration 4207).', NULL, now()) ON CONFLICT (key) DO NOTHING;

CREATE OR REPLACE FUNCTION record_relation_types_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND coalesce(public.app_ctx() ->> 'via', '') <> 'job' THEN
    RAISE EXCEPTION 'record_relation_types_json: a signed-in actor or a signed job is required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN (SELECT jsonb_build_object('version', coalesce((s.value ->> 'version')::int, 0), 'types', coalesce(s.value -> 'types', '[]'::jsonb),
    'updated_at', s.updated_at, 'updated_by', s.updated_by)
  FROM (SELECT 1) one LEFT JOIN public.settings s ON s.key = 'registers.relation_types');
END
$$;

CREATE OR REPLACE FUNCTION admin_save_relation_types(p_config jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur jsonb; v int; errs jsonb := '[]'::jsonb; g jsonb; i int := 0; p text; k text; keys text[] := ARRAY[]::text[]; out jsonb := '[]'::jsonb; before jsonb; after jsonb; used text;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at) VALUES ('registers.relation_types', '{"version":0,"types":[]}'::jsonb, 'Relation types (migration 4207).', NULL, now()) ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'registers.relation_types' FOR UPDATE;
  cur := public.record_relation_types_json();
  v := (cur ->> 'version')::int;
  IF p_version IS NOT NULL AND p_version <> v THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_config) IS DISTINCT FROM 'object' OR jsonb_typeof(p_config -> 'types') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/types', 'required', 'A list of types is required.')));
  END IF;
  IF jsonb_array_length(p_config -> 'types') > 30 THEN errs := errs || public.reg_err_item('/types', 'too_many', 'At most 30 types.'); END IF;
  FOR g IN SELECT e FROM jsonb_array_elements(p_config -> 'types') e LOOP
    i := i + 1; p := '/types/' || i;
    IF jsonb_typeof(g) <> 'object' THEN errs := errs || public.reg_err_item(p, 'invalid', 'An object.'); CONTINUE; END IF;
    FOR k IN SELECT jsonb_object_keys(g) LOOP
      IF k NOT IN ('key', 'label_en', 'label_ar', 'inverse_label_en', 'inverse_label_ar', 'blocking', 'active') THEN errs := errs || public.reg_err_item(p || '/' || k, 'unknown_key', 'Unknown key.'); END IF;
    END LOOP;
    IF coalesce(g ->> 'key', '') !~ '^[a-z][a-z0-9_]{1,29}$' THEN errs := errs || public.reg_err_item(p || '/key', 'invalid', '2 to 30 characters: a-z, 0-9, underscore, starting with a letter.');
    ELSIF g ->> 'key' = ANY (keys) THEN errs := errs || public.reg_err_item(p || '/key', 'duplicate', 'Used twice.');
    ELSE keys := keys || (g ->> 'key'); END IF;
    FOREACH k IN ARRAY ARRAY['label_en', 'label_ar', 'inverse_label_en', 'inverse_label_ar'] LOOP
      IF jsonb_typeof(g -> k) IS DISTINCT FROM 'string' OR length(btrim(g ->> k)) NOT BETWEEN 1 AND 60 THEN errs := errs || public.reg_err_item(p || '/' || k, 'invalid', '1 to 60 characters (both languages are required).'); END IF;
    END LOOP;
    FOREACH k IN ARRAY ARRAY['blocking', 'active'] LOOP
      IF jsonb_typeof(g -> k) IS DISTINCT FROM 'boolean' THEN errs := errs || public.reg_err_item(p || '/' || k, 'invalid', 'true or false.'); END IF;
    END LOOP;
  END LOOP;
  FOREACH k IN ARRAY ARRAY['blocks', 'duplicates', 'relates'] LOOP
    IF NOT (k = ANY (keys)) THEN errs := errs || public.reg_err_item('/types', 'required_type', 'The type ' || k || ' cannot be removed.'); END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_config -> 'types') e WHERE e ->> 'key' = 'blocks' AND (e ->> 'blocking' IS DISTINCT FROM 'true')) THEN
    errs := errs || public.reg_err_item('/types', 'blocks_must_block', 'The type blocks must stay a blocking type.');
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  SELECT q.relation_type INTO used FROM public.record_relations q WHERE NOT (q.relation_type = ANY (keys)) LIMIT 1;
  IF used IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/types', 'type_in_use', 'The type ' || used || ' is used by relations: switch it off instead of removing it.')));
  END IF;
  FOR g IN SELECT e FROM jsonb_array_elements(p_config -> 'types') e LOOP
    out := out || jsonb_build_object('key', g ->> 'key', 'label_en', btrim(g ->> 'label_en'), 'label_ar', btrim(g ->> 'label_ar'), 'inverse_label_en', btrim(g ->> 'inverse_label_en'),
      'inverse_label_ar', btrim(g ->> 'inverse_label_ar'), 'blocking', (g ->> 'blocking')::boolean, 'active', (g ->> 'active')::boolean);
  END LOOP;
  before := cur - 'updated_at' - 'updated_by';
  UPDATE public.settings SET value = jsonb_build_object('version', v + 1, 'types', out), updated_by = public.app_actor(), updated_at = now() WHERE key = 'registers.relation_types';
  after := public.record_relation_types_json();
  PERFORM public.log_audit_write('relation_types_update', 'setting', 'registers.relation_types', before, after - 'updated_at' - 'updated_by', btrim(p_reason));
  RETURN after;
END $$;

-- Door table: written and read only by the functions below (owner sham_definer). sham_app has no table right (app_grants.sql revokes it too).
ALTER TABLE record_relations OWNER TO sham_definer;
REVOKE ALL ON record_relations FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN REVOKE ALL ON record_relations FROM sham_app; END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_reset_owner') THEN GRANT SELECT, DELETE ON record_relations TO sham_reset_owner; END IF;
END $$;

-- Data reset coverage: a relation is record data and goes with its from record (the reset plan is patched in place, once, and raises when the anchor is gone).
DO $$
DECLARE def text; anchor text := '(''notifications'', ''delete'', ''notifications'','; hits int;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''record_relations''' IN def) = 0 THEN
    hits := (length(def) - length(replace(def, anchor, ''))) / length(anchor);
    IF hits <> 1 THEN RAISE EXCEPTION 'data_reset_plan: expected one notifications row to patch, found %', hits; END IF;
    def := replace(def, anchor, '(''record_relations'', ''delete'', ''*'', ''coalesce((SELECT e.parts FROM pg_temp.reset_ent e WHERE e.entity_id = t.from_entity), ''''{}''''::text[])''),' || chr(10) || '    ' || anchor);
    EXECUTE def;
  END IF;
END $$;

-- The delete order of data_reset_core lists every table once (it stops on a table without a place). record_relations points only at register_definitions
-- (kept) and carries entity ids with no foreign key, so it goes with the baselines, before the register records. Patched in place, first match only, idempotent (1181 pattern).
DO $$
DECLARE r record; def text; marker text := '''baseline_entries'', ''baseline_versions'','; hit int := 0;
BEGIN
  FOR r IN SELECT oid FROM pg_proc WHERE proname = 'data_reset_core' AND pronamespace = 'public'::regnamespace LOOP
    def := pg_get_functiondef(r.oid);
    IF position(marker IN def) > 0 THEN
      hit := hit + 1;
      IF position('''record_relations'',' IN def) = 0 THEN
        EXECUTE regexp_replace(def, marker, '''record_relations'', ' || marker);
      END IF;
    END IF;
  END LOOP;
  IF hit = 0 THEN RAISE EXCEPTION 'data_reset_core: the baseline_entries entry was not found'; END IF;
END $$;

CREATE OR REPLACE FUNCTION record_relations_of(p_register text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE src public.register_records; regs int[]; out jsonb := '[]'::jsonb; x record; o public.register_records; oregs int[];
BEGIN
  -- grant-gate: a signed-in actor, or a signed job context (via = job with a job_name); nothing else.
  IF public.app_actor() IS NULL AND (public.app_ctx_get('via') IS DISTINCT FROM 'job' OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'record_relations_of: sign in or job context required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT * INTO src FROM public.register_records r WHERE r.register_key = p_register AND r.entity_id = p_entity AND r.is_current AND r.state <> 'voided';
  IF NOT FOUND THEN RETURN out; END IF;
  IF NOT public.app_region_read(src.is_global, src.region_id) THEN RETURN out; END IF;
  FOR x IN
    SELECT q.id, q.relation_type, q.created_at, CASE WHEN q.from_entity = p_entity THEN 'to' ELSE 'from' END AS direction,
           CASE WHEN q.from_entity = p_entity THEN q.to_register ELSE q.from_register END AS other_register,
           CASE WHEN q.from_entity = p_entity THEN q.to_entity ELSE q.from_entity END AS other_entity
    FROM public.record_relations q WHERE q.from_entity = p_entity OR q.to_entity = p_entity ORDER BY q.created_at, q.id
  LOOP
    SELECT * INTO o FROM public.register_records r WHERE r.register_key = x.other_register AND r.entity_id = x.other_entity AND r.is_current AND r.state <> 'voided';
    CONTINUE WHEN NOT FOUND;
    oregs := public.wf_actor_regions(x.other_register, 'view');
    CONTINUE WHEN oregs IS NOT NULL AND NOT (o.is_global OR o.region_id = ANY (oregs));
    out := out || jsonb_build_array(jsonb_build_object('id', x.id, 'relation_type', x.relation_type, 'direction', x.direction,
      'register_key', x.other_register, 'entity_id', x.other_entity, 'record_id', o.id, 'state', o.state,
      'site_code', (SELECT s.site_code FROM public.sites s WHERE s.id = o.site_id), 'created_at', x.created_at));
  END LOOP;
  RETURN out;
END $$;

CREATE OR REPLACE FUNCTION record_relation_add(p_register text, p_entity uuid, p_to_register text, p_to_entity uuid, p_type text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE src public.register_records; dst public.register_records; dregs int[]; rid uuid; cyc boolean; tdef jsonb; bkeys text[];
BEGIN
  SELECT t INTO tdef FROM jsonb_array_elements(public.record_relation_types_json() -> 'types') t WHERE t ->> 'key' = p_type AND (t ->> 'active')::boolean;
  IF p_type IS NULL OR tdef IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/relation_type', 'invalid', 'Not an active relation type (Settings > Registers > Relation types).')));
  END IF;
  IF p_entity = p_to_entity THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_entity_id', 'self_relation', 'A record cannot relate to itself.')));
  END IF;
  SELECT * INTO src FROM public.register_records r WHERE r.register_key = p_register AND r.entity_id = p_entity AND r.is_current AND r.state <> 'voided';
  IF NOT FOUND OR NOT public.app_region_read(src.is_global, src.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.reg_require_grant(src.register_key, src.region_id, 'edit'::public."PermissionAction");
  SELECT * INTO dst FROM public.register_records r WHERE r.register_key = p_to_register AND r.entity_id = p_to_entity AND r.is_current AND r.state <> 'voided';
  dregs := public.wf_actor_regions(p_to_register, 'view');
  IF NOT FOUND OR (dregs IS NOT NULL AND NOT (dst.is_global OR dst.region_id = ANY (dregs))) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_entity_id', 'not_found', 'No such record that you can see.')));
  END IF;
  IF src.site_id IS DISTINCT FROM dst.site_id THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_entity_id', 'other_site', 'Both records must belong to the same site.')));
  END IF;
  IF (tdef ->> 'blocking')::boolean THEN
    SELECT coalesce(array_agg(t ->> 'key'), ARRAY[]::text[]) INTO bkeys FROM jsonb_array_elements(public.record_relation_types_json() -> 'types') t WHERE (t ->> 'blocking')::boolean;
    WITH RECURSIVE walk(e) AS (
      SELECT p_to_entity
      UNION
      SELECT q.to_entity FROM public.record_relations q JOIN walk w ON q.from_entity = w.e WHERE q.relation_type = ANY (bkeys))
    SELECT EXISTS (SELECT 1 FROM walk WHERE e = p_entity) INTO cyc;
    IF cyc THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_entity_id', 'cycle', 'This would make the records block each other.')));
    END IF;
  END IF;
  INSERT INTO public.record_relations (from_register, from_entity, to_register, to_entity, relation_type, created_by)
  VALUES (p_register, p_entity, p_to_register, p_to_entity, p_type, public.app_actor())
  ON CONFLICT (from_entity, to_entity, relation_type) DO NOTHING RETURNING id INTO rid;
  IF rid IS NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/to_entity_id', 'duplicate', 'This relation already exists.')));
  END IF;
  PERFORM public.log_audit_write('record_relation_add', 'register_record', src.id::text, NULL,
    jsonb_build_object('relation_id', rid, 'type', p_type, 'to_register', p_to_register, 'to_entity', p_to_entity), NULL);
  RETURN jsonb_build_object('id', rid);
END $$;

CREATE OR REPLACE FUNCTION record_relation_remove(p_register text, p_entity uuid, p_id uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE q public.record_relations; src public.register_records;
BEGIN
  SELECT * INTO q FROM public.record_relations x WHERE x.id = p_id AND x.from_register = p_register AND x.from_entity = p_entity;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found'); END IF;
  SELECT * INTO src FROM public.register_records r WHERE r.register_key = p_register AND r.entity_id = p_entity AND r.is_current;
  IF NOT FOUND OR NOT public.app_region_read(src.is_global, src.region_id) THEN PERFORM public.wf_err('not_found'); END IF;
  PERFORM public.reg_require_grant(src.register_key, src.region_id, 'edit'::public."PermissionAction");
  DELETE FROM public.record_relations WHERE id = p_id;
  PERFORM public.log_audit_write('record_relation_remove', 'register_record', src.id::text,
    jsonb_build_object('relation_id', p_id, 'type', q.relation_type, 'to_register', q.to_register, 'to_entity', q.to_entity), NULL, NULL);
  RETURN jsonb_build_object('id', p_id, 'removed', true);
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['record_relation_types_json()', 'admin_save_relation_types(jsonb,text,integer)', 'record_relations_of(text,uuid)', 'record_relation_add(text,uuid,text,uuid,text)', 'record_relation_remove(text,uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION record_relation_types_json(), admin_save_relation_types(jsonb, text, integer), record_relations_of(text, uuid), record_relation_add(text, uuid, text, uuid, text), record_relation_remove(text, uuid, uuid) TO sham_app;
  END IF;
END $$;

-- the catalogue changes only through admin_save_relation_types (audited): the generic settings door refuses it (guarded key)
DROP TRIGGER IF EXISTS b_settings_relation_types ON settings;
DROP TRIGGER IF EXISTS b_settings_relation_types_update ON settings;
DROP TRIGGER IF EXISTS b_settings_relation_types_delete ON settings;
CREATE TRIGGER b_settings_relation_types BEFORE INSERT ON settings FOR EACH ROW
  WHEN (NEW.key = 'registers.relation_types') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_relation_types_update BEFORE UPDATE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.relation_types' OR NEW.key = 'registers.relation_types') EXECUTE FUNCTION settings_guarded_keys();
CREATE TRIGGER b_settings_relation_types_delete BEFORE DELETE ON settings FOR EACH ROW
  WHEN (OLD.key = 'registers.relation_types') EXECUTE FUNCTION settings_guarded_keys();
