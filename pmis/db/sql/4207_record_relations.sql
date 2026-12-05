-- Typed record relations, stage 1 (records review 2026-12-05, gap I-3; docs/specs/i3-typed-relations-dependencies.md, docs/plans/2026-12-05-record-relations.md).
-- Declared links (register_links) hold one id in a field and have no type. This adds a separate, typed, many-to-many relation between two register records:
-- blocks, duplicates, relates. A relation never changes a record: it informs. No grant, role or permission key changes.
--   * record_relations: one row per (from record, to record, type), on the entity ids (it follows the record through its versions). No self relation.
--   * record_relations_of(register, entity): both directions; the other end is listed only when the caller holds the view right of its register in its region.
--   * record_relation_add(...): needs the edit right on the from record (reg_require_grant), the view right on the to record, the same site, and refuses a
--     cycle of `blocks`. record_relation_remove(id): the same edit right. Both write an audit row.
-- Additive. SAFE TO REPEAT. Mirror: apps/api/prisma/migrations/4207_record_relations/migration.sql (byte-identical).
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE IF NOT EXISTS record_relations (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  from_register  text NOT NULL REFERENCES register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  from_entity    uuid NOT NULL,
  to_register    text NOT NULL REFERENCES register_definitions (register_key) ON DELETE CASCADE ON UPDATE CASCADE,
  to_entity      uuid NOT NULL,
  relation_type  text NOT NULL CHECK (relation_type IN ('blocks', 'duplicates', 'relates')),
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
    CREATE POLICY rls_seed_write ON record_relations FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
  END IF;
END $$;

CREATE OR REPLACE FUNCTION record_relations_of(p_register text, p_entity uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE src public.register_records; regs int[]; out jsonb := '[]'::jsonb; x record; o public.register_records; oregs int[];
BEGIN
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
DECLARE src public.register_records; dst public.register_records; dregs int[]; rid uuid; cyc boolean;
BEGIN
  IF p_type IS NULL OR p_type NOT IN ('blocks', 'duplicates', 'relates') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/relation_type', 'invalid', 'blocks, duplicates or relates.')));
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
  IF p_type = 'blocks' THEN
    WITH RECURSIVE walk(e) AS (
      SELECT p_to_entity
      UNION
      SELECT q.to_entity FROM public.record_relations q JOIN walk w ON q.from_entity = w.e WHERE q.relation_type = 'blocks')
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
  FOREACH f IN ARRAY ARRAY['record_relations_of(text,uuid)', 'record_relation_add(text,uuid,text,uuid,text)', 'record_relation_remove(text,uuid,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION record_relations_of(text, uuid), record_relation_add(text, uuid, text, uuid, text), record_relation_remove(text, uuid, uuid) TO pmis_app;
  END IF;
END $$;
