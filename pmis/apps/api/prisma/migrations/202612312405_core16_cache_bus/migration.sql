-- 202612312405_core16_cache_bus
-- Mirror: db/sql/202612312405_core16_cache_bus.sql (byte-identical). Additive, safe to repeat.
-- CORE-16: cache invalidation between processes covers every cache.
-- 1) NOTIFY groups for users, roles and permissions (settings already sent
--    by 999642): every table whose change can stale a user/role/permission
--    cache sends its group on cache_invalidate.
-- 2) cache_stamp_json(): per-group stamp with row counts, so a deleted
--    setting/user/role/permission moves the stamp (poll fallback).

DO $$ DECLARE spec text[]; BEGIN
  FOREACH spec SLICE 1 IN ARRAY ARRAY[
      ['settings','settings'],
      ['users','users'],['local_credentials','users'],
      ['user_role_assignments','roles'],['roles','roles'],['group_members','roles'],
      ['permission_profiles','permissions'],['user_role_assignment_profiles','permissions'],
      ['delegations','permissions'],['delegation_grants','permissions']
    ] LOOP
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
               WHERE ns.nspname='public' AND c.relname=spec[1] AND c.relkind IN ('r','p')) THEN
      EXECUTE format('DROP TRIGGER IF EXISTS cache_invalidate_%s ON public.%I', spec[2] || '_' || spec[1], spec[1]);
      EXECUTE format('CREATE TRIGGER cache_invalidate_%s AFTER INSERT OR UPDATE OR DELETE ON public.%I '
                     'FOR EACH STATEMENT EXECUTE FUNCTION public.cache_invalidate_notify(%L)',
                     spec[2] || '_' || spec[1], spec[1], spec[2]);
    END IF;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.cache_stamp_json()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public AS $$
DECLARE
  grp text; tbl text; cnt bigint; stamp text; out jsonb := '{}'::jsonb;
  groups text[][] := ARRAY[
    ['settings','settings'],
    ['users','users'],['users','local_credentials'],
    ['roles','user_role_assignments'],['roles','roles'],['roles','group_members'],
    ['permissions','permission_profiles'],['permissions','user_role_assignment_profiles'],
    ['permissions','delegations'],['permissions','delegation_grants']
  ];
  spec text[];
BEGIN
  -- grant-gate: architecture_ops poll job or System Admin only; stamps
  -- disclose user/role/permission row movement to nobody else.
  IF NOT (public.app_is_seeding() OR public.app_actor_is_system_admin()
          OR public.app_ctx_get('job_name') = 'architecture_ops') THEN
    RAISE EXCEPTION 'permission denied' USING ERRCODE='insufficient_privilege';
  END IF;
  FOREACH spec SLICE 1 IN ARRAY groups LOOP
    grp := spec[1]; tbl := spec[2];
    IF EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid=c.relnamespace
               WHERE ns.nspname='public' AND c.relname=tbl AND c.relkind IN ('r','p')) THEN
      EXECUTE format('SELECT count(*) FROM public.%I', tbl) INTO cnt;
      stamp := coalesce(out->>grp,'') || tbl || ':' || cnt::text || ';';
      IF EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema='public' AND table_name=tbl AND column_name='updated_at') THEN
        EXECUTE format(\$f\$SELECT coalesce(max(updated_at)::text,'') FROM public.%I\$f\$, tbl) INTO stamp;
        stamp := coalesce(out->>grp,'') || tbl || ':' || cnt::text || ':' || stamp || ';';
      END IF;
      out := jsonb_set(out, ARRAY[grp], to_jsonb(md5(stamp)));
    END IF;
  END LOOP;
  RETURN out;
END $$;

DO $$ DECLARE r text; BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_definer') THEN
    EXECUTE 'ALTER FUNCTION public.cache_stamp_json() OWNER TO sham_definer';
  END IF;
  EXECUTE 'REVOKE ALL ON FUNCTION public.cache_stamp_json() FROM PUBLIC';
  FOREACH r IN ARRAY ARRAY['sham_app','pmis_app'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.cache_stamp_json() TO %I', r);
    END IF;
  END LOOP;
END $$;
