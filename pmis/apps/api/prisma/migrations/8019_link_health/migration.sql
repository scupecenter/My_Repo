-- 8019_link_health: the link health panel (L3). Read only, additive: one function, no table, no grant of a role changes.
-- Mirror: db/sql/8019_link_health.sql (kept identical to prisma/migrations/8019_link_health/migration.sql).
--
-- register_link_health(limit): per active declared link (register_links, 0409): `rows` (current records of the source register), `with_value`, `orphan_rows`
-- (the id is no current record of the target, the same rule as register_link_orphans, 0660), `empty_rows` (no value yet) and up to `limit` example records
-- of each kind, so an admin can open the record and fix it in one click. Nothing is changed here: a record is fixed through its own form (versioned, audited).
-- System Admin only, like the orphan report; SECURITY DEFINER because the counts span every region.
CREATE OR REPLACE FUNCTION register_link_health(p_limit integer DEFAULT 20) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  k record; lim integer := least(greatest(coalesce(p_limit, 20), 1), 50); out jsonb := '[]'::jsonb; n_rows integer; n_val integer; n_orph integer; n_empty integer; ex_o jsonb; ex_e jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    RAISE EXCEPTION 'Only a System Admin reads the link health.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  FOR k IN SELECT l.register_key, l.field_code, l.target_register FROM public.register_links l WHERE l.is_active ORDER BY l.sort_order, l.field_code LOOP
    SELECT count(*), count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> ''),
           count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') <> '' AND NOT EXISTS (
             SELECT 1 FROM public.register_records t WHERE t.register_key = k.target_register AND t.is_current
                AND (t.entity_id::text = r.data ->> k.field_code OR t.id::text = r.data ->> k.field_code))),
           count(*) FILTER (WHERE coalesce(r.data ->> k.field_code, '') = '')
      INTO n_rows, n_val, n_orph, n_empty
      FROM public.register_records r WHERE r.register_key = k.register_key AND r.is_current AND r.state <> 'voided';
    SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', x.id, 'entity_id', x.entity_id, 'site_id', x.site_id, 'value', x.data ->> k.field_code)), '[]'::jsonb) INTO ex_o
      FROM (SELECT r.id, r.entity_id, r.site_id, r.data FROM public.register_records r
             WHERE r.register_key = k.register_key AND r.is_current AND r.state <> 'voided' AND coalesce(r.data ->> k.field_code, '') <> ''
               AND NOT EXISTS (SELECT 1 FROM public.register_records t WHERE t.register_key = k.target_register AND t.is_current
                                 AND (t.entity_id::text = r.data ->> k.field_code OR t.id::text = r.data ->> k.field_code))
             ORDER BY r.updated_at DESC, r.id LIMIT lim) x;
    SELECT coalesce(jsonb_agg(jsonb_build_object('record_id', x.id, 'entity_id', x.entity_id, 'site_id', x.site_id)), '[]'::jsonb) INTO ex_e
      FROM (SELECT r.id, r.entity_id, r.site_id FROM public.register_records r
             WHERE r.register_key = k.register_key AND r.is_current AND r.state <> 'voided' AND coalesce(r.data ->> k.field_code, '') = ''
             ORDER BY r.updated_at DESC, r.id LIMIT lim) x;
    out := out || jsonb_build_array(jsonb_build_object('register_key', k.register_key, 'field_code', k.field_code, 'target_register', k.target_register,
             'rows', n_rows, 'with_value', n_val, 'orphan_rows', n_orph, 'empty_rows', n_empty, 'orphans', ex_o, 'empties', ex_e));
  END LOOP;
  RETURN jsonb_build_object('items', out);
END $$;

DO $$
BEGIN
  ALTER FUNCTION register_link_health(integer) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_link_health(integer) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION register_link_health(integer) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_link_health(integer) TO pmis_app;
  END IF;
END $$;
