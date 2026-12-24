-- 12704_pmo_digest_unsubscribe_door (C2-6 repair): the board-member opt-out door for the weekly
-- PMO settings digest. Mirror: db/sql/12704_pmo_digest_unsubscribe_door.sql (byte-identical).
--
-- The digest settings row (pmo.settings_digest, migration 10361) is written by an admin through
-- the settings engine door (admin_save_setting, 9640). A board member who is not an admin could
-- not write the row directly (the settings write guard refuses a non-admin direct write), so the
-- unsubscribe endpoint answered 403 for exactly the person it exists for. This door is the one
-- narrow write a signed-in person may make: it appends the caller's own id (app_actor(), never a
-- parameter) to the unsubscribed list, bumps the version and writes the same audit row the admin
-- save writes. It changes nothing else in the value, it is idempotent, and it grants no read or
-- write on any other key. No table, permission or registry change: the key, its owner door and
-- its screen stay as 10361/9912 declared them.

CREATE OR REPLACE FUNCTION public.pmo_digest_unsubscribe() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  actor uuid := public.app_actor();
  cur jsonb;
  nxt jsonb;
  unsub jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'pmo digest: no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.settings_digest' FOR UPDATE;
  cur := '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb
         || coalesce(cur, '{}'::jsonb);
  unsub := coalesce(cur -> 'unsubscribed', '[]'::jsonb);
  IF jsonb_typeof(unsub) <> 'array' THEN unsub := '[]'::jsonb; END IF;
  IF unsub @> to_jsonb(actor::text) THEN
    RETURN cur;
  END IF;
  nxt := cur || jsonb_build_object(
    'unsubscribed', unsub || to_jsonb(actor::text),
    'version', coalesce((cur ->> 'version')::integer, 1) + 1);
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.settings_digest', nxt,
          'Weekly summary of PMO settings changes for the portfolio board (C2-6): the day/time, the recipients (board members), the channel (in-app/email through the unified notifications module) and the per-member opt-outs. Off by default.',
          actor, clock_timestamp())
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('pmo_settings_digest_update', 'setting', 'pmo.settings_digest', cur, nxt,
    'Board member unsubscribed from the PMO settings digest.');
  RETURN nxt;
END $$;

DO $$
BEGIN
  EXECUTE 'ALTER FUNCTION public.pmo_digest_unsubscribe() OWNER TO pmis_definer';
  EXECUTE 'REVOKE ALL ON FUNCTION public.pmo_digest_unsubscribe() FROM PUBLIC';
  EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_digest_unsubscribe() TO pmis_definer';
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_digest_unsubscribe() TO pmis_app';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION public.pmo_digest_unsubscribe() TO sham_app';
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_digest_unsubscribe_door_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'pmo.settings_digest', 'door', 'pmo_digest_unsubscribe'),
        'C2-6 repair (migration 12704): the board-member unsubscribe door for the PMO settings digest; a signed-in member appends only their own id to the opt-out list, audited.');
