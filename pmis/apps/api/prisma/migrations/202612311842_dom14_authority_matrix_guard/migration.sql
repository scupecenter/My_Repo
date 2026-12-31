-- 202612311842_dom14_authority_matrix_guard (DOM-14, depends DOM-01):
-- governance.authority_matrix refuses roles that do not exist, on
-- every write path (settings trigger: PUT /settings/engine/value and
-- admin_save_setting alike). system:<code> must exist in roles,
-- committee:<code> in the steering member role list, kinds unique,
-- an amount needs a currency. The read door returns, per row, how
-- many active users hold each approver role, plus the role catalogue
-- the editor loads instead of a constant. Mirror: db/sql identical.
SELECT set_config('app.region_ids', '*', true);

CREATE OR REPLACE FUNCTION public.authority_matrix_validate(p_value jsonb) RETURNS void
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r jsonb; idx int := 0; kind text; role text; field text; seen text[] := '{}';
BEGIN
  IF p_value IS NULL OR jsonb_typeof(p_value -> 'rows') IS DISTINCT FROM 'array' THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      jsonb_build_array(jsonb_build_object('path', '/rows', 'code', 'invalid',
        'message', 'governance.authority_matrix needs a rows array.'))));
  END IF;
  FOR r IN SELECT * FROM jsonb_array_elements(p_value -> 'rows') LOOP
    idx := idx + 1;
    kind := coalesce(nullif(btrim(r ->> 'kind'), ''), 'row ' || idx);
    IF kind = ANY (seen) THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(jsonb_build_object('path', '/rows/' || (idx - 1) || '/kind', 'code', 'duplicate',
          'message', 'Authority matrix row ' || kind || ': duplicate kind.'))));
    END IF;
    seen := seen || kind;
    IF r -> 'max_amount' IS NOT NULL AND r -> 'max_amount' <> 'null'::jsonb
       AND coalesce(r ->> 'currency', '') !~ '^[A-Z]{3}$' THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
        jsonb_build_array(jsonb_build_object('path', '/rows/' || (idx - 1) || '/currency', 'code', 'required',
          'message', 'Authority matrix row ' || kind || ': max_amount needs a three-letter currency.'))));
    END IF;
    FOREACH field IN ARRAY ARRAY['approver_roles', 'recommender_roles', 'notify_roles'] LOOP
      FOR role IN SELECT * FROM jsonb_array_elements_text(coalesce(r -> field, '[]'::jsonb)) LOOP
        IF role LIKE 'system:%' THEN
          IF NOT EXISTS (SELECT 1 FROM public.roles WHERE code = substr(role, 8)) THEN
            PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
              jsonb_build_array(jsonb_build_object('path', '/rows/' || (idx - 1) || '/' || field, 'code', 'unknown_role',
                'message', 'Authority matrix row ' || kind || ': unknown role ' || role || ' (no such system role).'))));
          END IF;
        ELSIF role LIKE 'committee:%' THEN
          IF substr(role, 11) NOT IN ('chair','vice_chair','member','sponsor','pmo_secretary','presenter','observer') THEN
            PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
              jsonb_build_array(jsonb_build_object('path', '/rows/' || (idx - 1) || '/' || field, 'code', 'unknown_role',
                'message', 'Authority matrix row ' || kind || ': unknown role ' || role || ' (no such committee member role).'))));
          END IF;
        ELSE
          PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
            jsonb_build_array(jsonb_build_object('path', '/rows/' || (idx - 1) || '/' || field, 'code', 'unknown_role',
              'message', 'Authority matrix row ' || kind || ': role ' || role || ' needs a committee: or system: source.'))));
        END IF;
      END LOOP;
    END LOOP;
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION public.authority_matrix_guard_trg() RETURNS trigger
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF NEW.key = 'governance.authority_matrix' THEN
    PERFORM public.authority_matrix_validate(NEW.value);
  END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS authority_matrix_guard ON public.settings;
CREATE TRIGGER authority_matrix_guard
  BEFORE INSERT OR UPDATE OF value ON public.settings
  FOR EACH ROW EXECUTE FUNCTION public.authority_matrix_guard_trg();

-- Active users holding one authority role.
CREATE OR REPLACE FUNCTION public.authority_role_active_users(p_role text) RETURNS int
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT CASE
    WHEN p_role LIKE 'system:%' THEN (
      SELECT count(DISTINCT u.id)::int FROM public.users u
        JOIN public.user_role_assignments a ON a.user_id = u.id
        JOIN public.roles ro ON ro.id = a.role_id AND ro.code = substr(p_role, 8)
       WHERE u.status = 'active' AND u.deleted_at IS NULL
         AND (a.valid_to IS NULL OR a.valid_to > now()))
    WHEN p_role LIKE 'committee:%' THEN (
      SELECT count(DISTINCT m.user_id)::int FROM public.steering_committee_members m
        JOIN public.users u ON u.id = m.user_id AND u.status = 'active' AND u.deleted_at IS NULL
       WHERE m.role = substr(p_role, 11) AND m.status = 'active')
    ELSE 0 END
$$;

-- The editor door: stored matrix with per-row approver counts and the
-- live role catalogue (system roles from roles, committee member
-- roles), each with its active-user count.
CREATE OR REPLACE FUNCTION public.authority_matrix_json() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE m jsonb; rows_out jsonb;
BEGIN
  IF public.app_actor() IS NULL AND NOT public.app_is_seeding()
     AND (public.app_ctx_get('via') IS DISTINCT FROM 'job'
          OR public.app_ctx_get('job_name') IS NULL) THEN
    RAISE EXCEPTION 'authenticated actor or named job required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO m FROM public.settings WHERE key = 'governance.authority_matrix';
  m := coalesce(m, '{"enabled": false, "rows": []}'::jsonb);
  SELECT coalesce(jsonb_agg(
    r || jsonb_build_object(
      'approver_active_users', coalesce((SELECT sum(public.authority_role_active_users(x))
        FROM jsonb_array_elements_text(coalesce(r -> 'approver_roles', '[]'::jsonb)) x), 0),
      'role_active_users', coalesce((SELECT jsonb_object_agg(x, public.authority_role_active_users(x))
        FROM (SELECT DISTINCT y AS x FROM jsonb_array_elements_text(
          coalesce(r -> 'approver_roles', '[]'::jsonb) || coalesce(r -> 'recommender_roles', '[]'::jsonb)
          || coalesce(r -> 'notify_roles', '[]'::jsonb)) y) d), '{}'::jsonb))
    ORDER BY ord), '[]'::jsonb)
  INTO rows_out
  FROM jsonb_array_elements(coalesce(m -> 'rows', '[]'::jsonb)) WITH ORDINALITY AS e(r, ord);
  RETURN jsonb_build_object('enabled', coalesce((m ->> 'enabled')::boolean, false),
    'rows', rows_out,
    'roles', coalesce((SELECT jsonb_agg(x ORDER BY x ->> 'value') FROM (
        SELECT jsonb_build_object('value', 'system:' || ro.code, 'label_en', ro.name_en,
                 'label_ar', coalesce(ro.name_ar, ro.name_en),
                 'active_users', public.authority_role_active_users('system:' || ro.code)) AS x
          FROM public.roles ro WHERE ro.is_active
        UNION ALL
        SELECT jsonb_build_object('value', 'committee:' || c, 'label_en', c, 'label_ar', c,
                 'active_users', public.authority_role_active_users('committee:' || c))
          FROM unnest(ARRAY['chair','vice_chair','member','sponsor','pmo_secretary','presenter','observer']) c
      ) s), '[]'::jsonb));
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['authority_matrix_validate(jsonb)','authority_matrix_guard_trg()',
    'authority_role_active_users(text)','authority_matrix_json()'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
END $$;

-- DOM-14 repair: definer owner for every door; sham_app EXECUTE only for
-- entry doors (API/job-called), internal helpers stay owner-only.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT p.proname, pg_get_function_identity_arguments(p.oid) AS args
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
     WHERE n.nspname = 'public' AND p.proname = ANY (ARRAY['authority_matrix_guard_trg','authority_matrix_json','authority_matrix_validate','authority_role_active_users'])
  LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION public.%I(%s) FROM PUBLIC', r.proname, r.args);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
      EXECUTE format('ALTER FUNCTION public.%I(%s) OWNER TO sham_definer', r.proname, r.args);
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_definer', r.proname, r.args);
    END IF;
    IF r.proname = ANY (ARRAY['authority_matrix_json'])
       AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION public.%I(%s) TO sham_app', r.proname, r.args);
    END IF;
  END LOOP;
END $$;
