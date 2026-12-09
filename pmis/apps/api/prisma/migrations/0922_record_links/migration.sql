-- 0922 (FR-2, F2 record links): one store for "this record points at that record", driven by the entity_kinds catalogue (0921).
-- Additive only: no existing column, policy, grant or permission rule changes; the enforce switch of register_links stays as it is.
--   1. link_types: the kinds of link (code, labels EN/AR, from kind, to kind, where it comes from). Seeded here with `register_field` (a Register links
--      field that holds the id of another register record). Further sources (foreign keys, ids kept in other JSON, per-feature link tables) are added as
--      rows by later changes; labels, active flag and order are edited in Settings > Registers > Link types. Hidden, never deleted.
--   2. record_links: the derived mirror of those links, one row per (type, from record, to record, source). It is written ONLY by the sync below (the
--      source of truth stays the field in register_records.data), so nothing is typed twice. A row is readable only when BOTH ends are readable by the
--      caller (row-level security of each end applies through entity_ref); there is no write grant.
--   3. The sync: backfill now, then after every change of a register record (the latest non-voided version of the entity decides) and of the
--      register_links declarations (Settings), so the store never lags the field.
--   4. record_links_of(kind, id): both directions of one record, with label, state, href and the module and region of the other end for the caller's check.
-- Reuses: register_links (the declarations), entity_ref (labels and hrefs), the settings write pattern (If-Match, reason, audit), the data reset plan.
SELECT set_config('app.region_ids', '*', true);

CREATE TABLE link_types (
  code        text PRIMARY KEY CHECK (code ~ '^[a-z][a-z0-9_]{1,40}$'),
  name_en     text NOT NULL CHECK (char_length(btrim(name_en)) BETWEEN 2 AND 100),
  name_ar     text,
  from_kind   text NOT NULL REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT,
  to_kind     text NOT NULL REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT,
  source      text NOT NULL CHECK (source IN ('register_field', 'foreign_key', 'json_ids', 'feature_table', 'manual')),
  is_active   boolean NOT NULL DEFAULT true,
  sort_order  integer NOT NULL DEFAULT 0,
  version     integer NOT NULL DEFAULT 1,
  updated_at  timestamptz(6) NOT NULL DEFAULT now(),
  updated_by  uuid
);
COMMENT ON TABLE link_types IS '0922 (FR-2): the kinds of link kept in record_links. Seeded by migration; labels, active flag and order are edited in Settings > Registers > Link types through admin_save_link_type.';
-- Review audit batch 6: row-level security on, like every other table (tools/check-rls.mjs). link_types is a global catalogue with no site data:
-- the app role reads it (record_links_of runs as the caller), nothing else changes. The writes run as pmis_definer, whose BYPASSRLS attribute (not ownership) exempts them from the policies
-- (admin_save_link_type); the data reset (app_is_seeding()) may write it. No grant is added.
ALTER TABLE link_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE link_types FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON link_types FOR SELECT USING (true);
CREATE POLICY rls_seed_write ON link_types FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());
INSERT INTO link_types (code, name_en, name_ar, from_kind, to_kind, source, sort_order) VALUES
  ('register_field', 'Register link field', 'حقل ربط سجل', 'register_record', 'register_record', 'register_field', 10);

CREATE TABLE record_links (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_type  text NOT NULL REFERENCES link_types (code) ON UPDATE CASCADE ON DELETE RESTRICT,
  from_kind  text NOT NULL REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT,
  from_id    uuid NOT NULL,
  to_kind    text NOT NULL REFERENCES entity_kinds (kind) ON UPDATE CASCADE ON DELETE RESTRICT,
  to_id      uuid NOT NULL,
  source_ref text NOT NULL,
  created_at timestamptz(6) NOT NULL DEFAULT now(),
  UNIQUE (link_type, from_kind, from_id, to_kind, to_id, source_ref)
);
CREATE INDEX record_links_from ON record_links (from_kind, from_id);
CREATE INDEX record_links_to ON record_links (to_kind, to_id);
COMMENT ON TABLE record_links IS '0922 (FR-2): derived mirror of the links between records. Written only by record_links_sync(); the field in the source record stays the truth.';

ALTER TABLE record_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE record_links FORCE ROW LEVEL SECURITY;
CREATE POLICY rls_select ON record_links FOR SELECT USING (
  app_is_seeding()
  OR (EXISTS (SELECT 1 FROM entity_ref(from_kind, from_id)) AND EXISTS (SELECT 1 FROM entity_ref(to_kind, to_id))));
CREATE POLICY rls_seed_write ON record_links FOR ALL USING (app_is_seeding()) WITH CHECK (app_is_seeding());

-- 3. The sync: rebuild the register_field links of one entity, of one register, or of all (NULL, NULL).
CREATE OR REPLACE FUNCTION record_links_sync(p_register text, p_entity uuid) RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  -- grant-gate: trigger-only sync; runs from the z_record_links_sync / z_record_links_gone triggers on register_records and register_links, never called by the API directly. Rebuilds the derived register_field links of the touched rows only.
  DELETE FROM public.record_links l
   WHERE l.link_type = 'register_field'
     AND (p_entity IS NULL OR l.from_id = p_entity)
     AND (p_register IS NULL OR split_part(l.source_ref, '.', 1) = p_register);
  INSERT INTO public.record_links (link_type, from_kind, from_id, to_kind, to_id, source_ref)
  SELECT 'register_field', 'register_record', r.entity_id, 'register_record', (r.data ->> k.field_code)::uuid, k.register_key || '.' || k.field_code
    FROM (SELECT DISTINCT ON (x.entity_id) x.* FROM public.register_records x
           WHERE x.state <> 'voided' AND (p_entity IS NULL OR x.entity_id = p_entity) AND (p_register IS NULL OR x.register_key = p_register)
           ORDER BY x.entity_id, x.is_current DESC, x.version_no DESC) r
    JOIN public.register_links k ON k.register_key = r.register_key AND k.is_active
   WHERE (r.data ->> k.field_code) ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
  ON CONFLICT DO NOTHING;
END $$;

CREATE OR REPLACE FUNCTION record_links_sync_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF TG_TABLE_NAME = 'register_links' THEN
    PERFORM public.record_links_sync(coalesce(NEW.register_key, OLD.register_key), NULL);
  ELSE
    PERFORM public.record_links_sync(NULL, NEW.entity_id);
  END IF;
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_record_links_sync ON register_records;
CREATE TRIGGER z_record_links_sync AFTER INSERT OR UPDATE OF data, state, is_current ON register_records
  FOR EACH ROW EXECUTE FUNCTION record_links_sync_trg();
CREATE OR REPLACE FUNCTION record_links_gone_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  PERFORM public.record_links_sync(NULL, OLD.entity_id);
  RETURN NULL;
END $$;
DROP TRIGGER IF EXISTS z_record_links_gone ON register_records;
CREATE TRIGGER z_record_links_gone AFTER DELETE ON register_records
  FOR EACH ROW EXECUTE FUNCTION record_links_gone_trg();
DROP TRIGGER IF EXISTS z_record_links_sync ON register_links;
CREATE TRIGGER z_record_links_sync AFTER INSERT OR UPDATE OR DELETE ON register_links
  FOR EACH ROW EXECUTE FUNCTION record_links_sync_trg();

-- 4. Both directions of one record. The two tables are definer-only: record_links_raw (door) reads the stored rows, and record_links_of (invoker)
-- keeps only the rows whose two ends the caller can read, through entity_ref, the same rule as the table policy.
CREATE OR REPLACE FUNCTION record_links_raw(p_kind text, p_id uuid) RETURNS TABLE (link_type text, name_en text, name_ar text, sort_order integer,
  from_kind text, from_id uuid, to_kind text, to_id uuid, source_ref text, other_kind text, other_id uuid, other_module text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding() THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN QUERY
  SELECT t.code::text, t.name_en::text, t.name_ar::text, t.sort_order::int, l.from_kind::text, l.from_id, l.to_kind::text, l.to_id, l.source_ref::text,
         x.ok::text, x.oid, k.module_key::text
    FROM public.record_links l
    JOIN public.link_types t ON t.code = l.link_type AND t.is_active
    JOIN LATERAL (SELECT CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN l.to_kind ELSE l.from_kind END AS ok,
                          CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN l.to_id ELSE l.from_id END AS oid) x ON true
    JOIN public.entity_kinds k ON k.kind = x.ok AND k.is_active
   WHERE (l.from_kind = p_kind AND l.from_id = p_id) OR (l.to_kind = p_kind AND l.to_id = p_id)
   LIMIT 2000;
END $$;

CREATE OR REPLACE FUNCTION record_links_of(p_kind text, p_id uuid) RETURNS jsonb
LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, public AS $$
  SELECT coalesce(jsonb_agg(o ORDER BY o ->> 'type_order', o ->> 'label'), '[]'::jsonb) FROM (
    SELECT jsonb_build_object(
      'link_type', l.link_type, 'link_name_en', l.name_en, 'link_name_ar', l.name_ar, 'type_order', lpad(l.sort_order::text, 6, '0'),
      'direction', CASE WHEN l.from_kind = p_kind AND l.from_id = p_id THEN 'out' ELSE 'in' END,
      'source_ref', l.source_ref, 'kind', e.kind, 'id', e.id, 'label', e.label, 'state', e.state, 'site_id', e.site_id, 'region_id', e.region_id,
      'register_key', rr.register_key, 'is_global', coalesce(rr.is_global, false),
      'module_key', coalesce(d.module_key, l.other_module),
      'href', CASE WHEN e.href IS NULL THEN NULL ELSE replace(e.href, '{register_key}', coalesce(rr.register_key, '')) END) AS o
    FROM public.record_links_raw(p_kind, p_id) l
    JOIN LATERAL public.entity_ref(l.other_kind, l.other_id) e ON true
    JOIN LATERAL public.entity_ref(p_kind, p_id) me ON true
    LEFT JOIN LATERAL (SELECT r.register_key, r.is_global FROM public.register_records r WHERE l.other_kind = 'register_record' AND r.entity_id = l.other_id
                        ORDER BY r.is_current DESC, r.version_no DESC LIMIT 1) rr ON true
    LEFT JOIN public.register_definitions d ON d.register_key = rr.register_key
    LIMIT 500) s
$$;

-- Settings read and write (name, Arabic name, active flag, order only).
CREATE OR REPLACE FUNCTION link_types_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;  -- door rule
  RETURN (SELECT coalesce(jsonb_agg(jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar, 'from_kind', t.from_kind, 'to_kind', t.to_kind,
    'source', t.source, 'is_active', t.is_active, 'sort_order', t.sort_order, 'version', t.version,
    'link_count', (SELECT count(*) FROM public.record_links l WHERE l.link_type = t.code)) ORDER BY t.sort_order, t.code), '[]'::jsonb)
  FROM public.link_types t);
END $$;

CREATE OR REPLACE FUNCTION admin_save_link_type(p_code text, p_patch jsonb, p_reason text, p_version integer) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE cur public.link_types%ROWTYPE; before jsonb; after jsonb; errs jsonb := '[]'::jsonb; k text; n_en text; n_ar text; act boolean; srt int;
BEGIN
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  SELECT * INTO cur FROM public.link_types WHERE code = p_code FOR UPDATE;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'Unknown link type.')); END IF;
  IF p_version IS NOT NULL AND p_version <> cur.version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF jsonb_typeof(p_patch) <> 'object' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/', 'invalid', 'An object.'))); END IF;
  FOR k IN SELECT jsonb_object_keys(p_patch) LOOP
    IF NOT (k = ANY (ARRAY['name_en', 'name_ar', 'is_active', 'sort_order'])) THEN errs := errs || public.reg_err_item('/' || k, 'unknown_field', 'name_en, name_ar, is_active or sort_order.'); END IF;
  END LOOP;
  n_en := coalesce(p_patch ->> 'name_en', cur.name_en);
  n_ar := CASE WHEN p_patch ? 'name_ar' THEN nullif(btrim(p_patch ->> 'name_ar'), '') ELSE cur.name_ar END;
  IF char_length(btrim(n_en)) NOT BETWEEN 2 AND 100 THEN errs := errs || public.reg_err_item('/name_en', 'invalid', '2 to 100 characters.'); END IF;
  IF p_patch ? 'is_active' AND jsonb_typeof(p_patch -> 'is_active') <> 'boolean' THEN errs := errs || public.reg_err_item('/is_active', 'invalid', 'true or false.'); END IF;
  IF p_patch ? 'sort_order' AND (jsonb_typeof(p_patch -> 'sort_order') <> 'number' OR (p_patch ->> 'sort_order') !~ '^[0-9]{1,5}$') THEN errs := errs || public.reg_err_item('/sort_order', 'invalid', 'A whole number 0 to 99999.'); END IF;
  IF errs <> '[]'::jsonb THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  act := coalesce((p_patch ->> 'is_active')::boolean, cur.is_active);
  srt := coalesce((p_patch ->> 'sort_order')::int, cur.sort_order);
  before := jsonb_build_object('code', cur.code, 'name_en', cur.name_en, 'name_ar', cur.name_ar, 'is_active', cur.is_active, 'sort_order', cur.sort_order, 'version', cur.version);
  UPDATE public.link_types SET name_en = btrim(n_en), name_ar = n_ar, is_active = act, sort_order = srt, version = version + 1, updated_at = now(), updated_by = public.app_actor() WHERE code = p_code;
  SELECT jsonb_build_object('code', t.code, 'name_en', t.name_en, 'name_ar', t.name_ar, 'is_active', t.is_active, 'sort_order', t.sort_order, 'version', t.version) INTO after FROM public.link_types t WHERE t.code = p_code;
  PERFORM public.log_audit_write('link_type_update', 'link_type', p_code, before, after, btrim(p_reason));
  RETURN after || jsonb_build_object('from_kind', cur.from_kind, 'to_kind', cur.to_kind, 'source', cur.source,
    'link_count', (SELECT count(*) FROM public.record_links l WHERE l.link_type = p_code));
END $$;

-- Ownership and grants (0166 pattern). The tables are definer-only; the app role reads them through record_links_raw and record_links_of and writes nothing.
DO $$
DECLARE f text;
BEGIN
  ALTER TABLE link_types OWNER TO pmis_definer;
  ALTER TABLE record_links OWNER TO pmis_definer;
  FOREACH f IN ARRAY ARRAY['record_links_sync(text,uuid)', 'record_links_sync_trg()', 'record_links_gone_trg()', 'link_types_json()', 'admin_save_link_type(text,jsonb,text,integer)', 'record_links_raw(text,uuid)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
  END LOOP;
  REVOKE ALL ON FUNCTION record_links_of(text, uuid) FROM PUBLIC;
  REVOKE ALL ON link_types, record_links FROM PUBLIC;
  GRANT SELECT ON link_types, record_links TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.record_links_raw(text, uuid) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.link_types_json() TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.admin_save_link_type(text, jsonb, text, integer) TO pmis_app;
    GRANT EXECUTE ON FUNCTION public.record_links_of(text, uuid) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN GRANT SELECT, UPDATE ON public.link_types, public.record_links TO pmis_reset_owner; END IF;
END $$;

-- Backfill from the existing declared links and records (the trigger keeps it current after this).
SELECT record_links_sync(NULL, NULL);

-- Data reset coverage: link_types is configuration and record_links a derived mirror, both KEEP. A reset deletes register records, and the trigger below
-- removes the links of a deleted record (recomputed from what remains), so the kept mirror never points out of a record that is gone.
-- data_reset_plan() is patched in place, never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''link_types''' IN def) = 0 THEN
    IF position('''list_catalogues'', ''list_values''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the list_catalogues entry was not found'; END IF;
    def := replace(def, '''list_catalogues'', ''list_values''', '''list_catalogues'', ''list_values'', ''link_types'', ''record_links''');
  END IF;
  EXECUTE def;
END $$;
