-- 4280: announcement targets are checked when written and counted as uses (links and relations gap 23). No table, no column, no new right.
--
-- 1. role_in_use() also counts announcement_targets of kind 'role'. A role an announcement was aimed at is now a protected reference.
--    CREATE OR REPLACE keeps the owner and the grants of 0008 / 0016.
-- 2. ann_send() refuses a target id that does not exist (user, group, role or department), so announcement_targets.target_id, which has
--    no foreign key because four kinds share the column, cannot hold an unknown id from now on. Rows already stored are not touched.
-- Same recipients rule as before: an inactive group still reaches nobody; an inactive role or department is accepted as before.

CREATE OR REPLACE FUNCTION role_in_use(p_role uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.user_role_assignments WHERE role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.matrix_cell_assignees WHERE kind = 'role' AND ref_id = p_role)
      OR EXISTS (SELECT 1 FROM public.delegations WHERE target_role_id = p_role)
      OR EXISTS (SELECT 1 FROM public.announcement_targets WHERE kind = 'role' AND target_id = p_role)
$$;

CREATE OR REPLACE FUNCTION ann_send(p_title text, p_body text, p_all boolean, p_users uuid[], p_groups uuid[], p_roles uuid[],
  p_departments uuid[]) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE a uuid := public.app_actor(); aid uuid; n int;
BEGIN
  IF a IS NULL OR NOT public.app_actor_is_admin('announcements', 'create') THEN
    RAISE EXCEPTION 'System Admin or a delegation of announcements.create required' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- An announcement can reach any region, so a delegate needs an all-regions delegation (as in idm_need_global).
  IF NOT public.app_actor_is_system_admin() AND public.app_actor_region_filter('announcements', 'create') IS NOT NULL THEN
    RAISE EXCEPTION 'sending announcements needs an all-regions delegation' USING ERRCODE = 'insufficient_privilege';
  END IF;
  -- Every target must exist (checked here because the shared target_id column cannot carry a foreign key).
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_users, '{}')) t WHERE NOT EXISTS (SELECT 1 FROM public.users x WHERE x.id = t))
  OR EXISTS (SELECT 1 FROM unnest(coalesce(p_groups, '{}')) t WHERE NOT EXISTS (SELECT 1 FROM public.groups x WHERE x.id = t))
  OR EXISTS (SELECT 1 FROM unnest(coalesce(p_roles, '{}')) t WHERE NOT EXISTS (SELECT 1 FROM public.roles x WHERE x.id = t))
  OR EXISTS (SELECT 1 FROM unnest(coalesce(p_departments, '{}')) t WHERE NOT public.idm_department_exists(t)) THEN
    RAISE EXCEPTION 'announcement target does not exist';
  END IF;
  INSERT INTO public.announcements (title, body, audience_all, created_by) VALUES (btrim(p_title), p_body, coalesce(p_all, false), a)
  RETURNING id INTO aid;
  INSERT INTO public.announcement_targets (announcement_id, kind, target_id)
  SELECT aid, k, t FROM (
    SELECT 'user' AS k, unnest(coalesce(p_users, '{}')) AS t UNION SELECT 'group', unnest(coalesce(p_groups, '{}'))
    UNION SELECT 'role', unnest(coalesce(p_roles, '{}')) UNION SELECT 'department', unnest(coalesce(p_departments, '{}'))) x;
  -- Recipients are fixed now: active users matching any target (role = an assignment valid today), never the sender.
  INSERT INTO public.announcement_recipients (announcement_id, user_id)
  SELECT DISTINCT aid, u.id FROM public.users u
  WHERE u.status = 'active' AND NOT u.is_break_glass AND u.id <> a AND (
        coalesce(p_all, false)
     OR u.id = ANY (coalesce(p_users, '{}'))
     OR u.department_id = ANY (coalesce(p_departments, '{}'))
     OR EXISTS (SELECT 1 FROM public.group_members gm JOIN public.groups g ON g.id = gm.group_id AND g.is_active
                WHERE gm.user_id = u.id AND gm.group_id = ANY (coalesce(p_groups, '{}')))
     OR EXISTS (SELECT 1 FROM public.user_role_assignments r WHERE r.user_id = u.id AND r.role_id = ANY (coalesce(p_roles, '{}'))
                AND r.valid_from <= now() AND (r.valid_to IS NULL OR r.valid_to > now())));
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'no active recipient matches this audience'; END IF;
  INSERT INTO public.audit_log (action, entity_type, entity_id, after, actor_id)
  VALUES ('announcement_sent', 'announcement', aid::text, jsonb_build_object('title', btrim(p_title), 'recipients', n), a);
  RETURN aid;
END $$;

-- The departments leg of the target check above reads through idm_department_exists (owner pmis_identity_owner, which already
-- holds SELECT on departments from 0011): definer code never touches the table directly, the same convention as the idm_* doors
-- of 0405 and 0872. No table-access widening.
CREATE OR REPLACE FUNCTION public.idm_department_exists(p_id uuid) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT EXISTS (SELECT 1 FROM public.departments x WHERE x.id = p_id)
$$;
DO $$
BEGIN
  EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_identity_owner', 'idm_department_exists(uuid)');
  EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', 'idm_department_exists(uuid)');
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', 'idm_department_exists(uuid)');
END $$;
