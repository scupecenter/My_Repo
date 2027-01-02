-- 5087: AU-09, a deactivated user's open claimed tasks return to the group or cell, with an audit entry.
-- Mirror: db/sql/202701021700_return_claims_on_deactivation.sql (kept byte-identical).
--
-- WHY. A task can be claimed (pinned to one person, task_instances.ball_in_court_user_id) at a group level. When that person's account is
-- deactivated the task stayed pinned to them, so the rest of the group could not take it and only the "holder deactivated" alert (0140) showed it.
-- Now the pin is released at the moment the account becomes disabled, and the task is open to every eligible holder of its level again. A level that
-- has a single eligible holder who is the deactivated user is on nobody; the existing holder_deactivated alert of 0140 still lists it for the lead.
--
-- WHAT THIS ADDS.
--   1. users_return_claims(): an AFTER UPDATE OF status trigger function on users, fired when the status becomes 'disabled' from another status. That
--      covers every path that deactivates an account: idm_set_user_status (Users > status), idm_delete_user (soft delete sets disabled), and any
--      later door, because it sits on the table and not on one function. For each task of that user in an open state (open, entry, in_review,
--      in_approval) it clears the pin, bumps the row version and writes one audit row (task_claim_returned, entity task_instance, before = the holder and
--      the level, after = nobody, reason "holder deactivated"). One summary audit row (user_claims_returned, entity user) records the count.
--      Suspended accounts are not deactivated: their claims stay.
--   2. A limit in Settings > Security > Limits: users.return_claims_on_deactivation (switch, 1 = on, default 1, 0 = off). ops_limits_catalogue() is an
--      accumulating function, so it is patched in place (the 0592 pattern), never rebuilt from an old copy.
-- No new permission key, no grant to sham_app. The function is SECURITY DEFINER, owned by sham_definer, PUBLIC revoked. The task history and data of
-- the task are untouched; only the claim is released (the same effect as wf_release by the holder). Idempotent: a second run changes nothing.

CREATE OR REPLACE FUNCTION public.users_return_claims() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r record; n integer := 0;
BEGIN
  IF NEW.status IS DISTINCT FROM 'disabled' OR OLD.status IS NOT DISTINCT FROM 'disabled' THEN RETURN NULL; END IF;
  IF coalesce(public.ops_limit('users.return_claims_on_deactivation'), 1) = 0 THEN RETURN NULL; END IF;
  FOR r IN
    SELECT id, state::text AS state, current_level FROM public.task_instances
    WHERE ball_in_court_user_id = NEW.id AND state IN ('open', 'entry', 'in_review', 'in_approval') ORDER BY id FOR UPDATE
  LOOP
    UPDATE public.task_instances SET ball_in_court_user_id = NULL, version = version + 1, updated_at = now() WHERE id = r.id;
    INSERT INTO public.audit_log (action, entity_type, entity_id, "before", "after", reason, actor_id)
    VALUES ('task_claim_returned', 'task_instance', r.id::text,
            jsonb_build_object('ball_in_court_user_id', NEW.id, 'state', r.state, 'level', r.current_level),
            jsonb_build_object('ball_in_court_user_id', NULL), 'holder deactivated', public.app_actor());
    n := n + 1;
  END LOOP;
  IF n > 0 THEN
    INSERT INTO public.audit_log (action, entity_type, entity_id, "before", "after", reason, actor_id)
    VALUES ('user_claims_returned', 'user', NEW.id::text, NULL, jsonb_build_object('tasks_returned', n), 'holder deactivated', public.app_actor());
  END IF;
  RETURN NULL;
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_definer') THEN
    ALTER FUNCTION public.users_return_claims() OWNER TO sham_definer;
    REVOKE ALL ON FUNCTION public.users_return_claims() FROM PUBLIC;
    GRANT EXECUTE ON FUNCTION public.users_return_claims() TO sham_definer;
    GRANT SELECT, UPDATE ON public.task_instances TO sham_definer;
    GRANT SELECT, INSERT ON public.audit_log TO sham_definer;
  END IF;
END $$;

DROP TRIGGER IF EXISTS z_users_return_claims ON public.users;
CREATE TRIGGER z_users_return_claims AFTER UPDATE OF status ON public.users
  FOR EACH ROW WHEN (NEW.status = 'disabled' AND OLD.status IS DISTINCT FROM 'disabled') EXECUTE FUNCTION public.users_return_claims();

-- The limit joins Settings > Security > Limits (patched in place, anchored on the first key of the list).
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''session.idle_hours''';
  entry text := E'jsonb_build_object(''key'', ''users.return_claims_on_deactivation'', ''group'', ''sessions'', ''unit'', ''switch'', ''default'', 1, ''min'', 0, ''max'', 1),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('users.return_claims_on_deactivation' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the first key of the limit list was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;
