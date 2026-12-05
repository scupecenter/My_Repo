-- 0914 admin_db_sizes: the size of the database and of its largest tables, for Settings > Data > System health.
-- Read only. A System Admin only (anyone else gets insufficient_privilege, which the API answers 403). It reads the catalogue (pg_class) and changes nothing:
-- no table, grant, policy or setting is touched.
CREATE OR REPLACE FUNCTION admin_db_sizes() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE res jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    RAISE EXCEPTION 'database sizes: System Admin required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT jsonb_build_object(
    'database_bytes', pg_database_size(current_database()),
    'tables', coalesce((
      SELECT jsonb_agg(jsonb_build_object('name', t.relname, 'total_bytes', t.b, 'approx_rows', t.n) ORDER BY t.b DESC, t.relname)
      FROM (
        SELECT c.relname::text AS relname, pg_total_relation_size(c.oid)::bigint AS b, greatest(c.reltuples, 0)::bigint AS n
        FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
        WHERE ns.nspname = 'public' AND c.relkind IN ('r', 'p') AND NOT c.relispartition
        ORDER BY pg_total_relation_size(c.oid) DESC, c.relname LIMIT 20
      ) t), '[]'::jsonb)) INTO res;
  RETURN res;
END $$;

ALTER FUNCTION admin_db_sizes() OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION admin_db_sizes() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION admin_db_sizes() TO pmis_definer;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN GRANT EXECUTE ON FUNCTION admin_db_sizes() TO pmis_app; END IF;
END $$;
