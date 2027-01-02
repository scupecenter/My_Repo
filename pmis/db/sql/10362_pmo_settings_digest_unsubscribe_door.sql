-- 10362_pmo_settings_digest_unsubscribe_door: the board-member opt-out door for
-- the PMO settings digest (C2-6, seeded by 10361, declared by 9912).
-- Mirror: db/sql/10362_pmo_settings_digest_unsubscribe_door.sql (kept byte-identical).
-- Number: 10362 is free on main and in the reservation ledger; it sorts after
-- 10361 in lexicographic order. The function body binds late (plpgsql), so the
-- settings table, app_actor (003/068), log_audit_write (044) and
-- settings_changed_emit (9640) only need to exist when it runs, which they do
-- on every installed database.
--
-- Why a door: the digest settings value is written through the one settings
-- write door, admin_save_setting (9640), which requires an admin.settings
-- editor. A board member unsubscribing is not a settings admin, and the
-- architecture gate refuses a direct settings-table write in API code. This
-- narrow definer door is the whole opt-out: it appends only the signed-in
-- actor to the unsubscribed list of pmo.settings_digest, bumps the version
-- inside the value, audits before/after and emits the settings-changed
-- event. It cannot change any other field, and unsubscribing twice is a
-- no-op that returns the current value. No new table, key or permission.

CREATE OR REPLACE FUNCTION public.pmo_settings_digest_unsubscribe() RETURNS jsonb
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a uuid := public.app_actor(); cur jsonb; nxt jsonb;
BEGIN
  IF a IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.settings_digest' FOR UPDATE;
  IF cur IS NULL THEN
    cur := '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb;
  END IF;
  IF coalesce(cur -> 'unsubscribed', '[]'::jsonb) @> jsonb_build_array(a::text) THEN
    RETURN cur;
  END IF;
  nxt := cur || jsonb_build_object(
    'version', coalesce((cur ->> 'version')::int, 1) + 1,
    'unsubscribed', coalesce(cur -> 'unsubscribed', '[]'::jsonb) || jsonb_build_array(a::text));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.settings_digest', nxt,
          'Weekly summary of PMO settings changes for the portfolio board (C2-6).', a, clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
                                   updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('pmo_settings_digest_unsubscribe'::text, 'setting'::text,
    'pmo.settings_digest'::text, cur, nxt,
    'Board member unsubscribed from the PMO settings digest.'::text);
  PERFORM public.settings_changed_emit('pmo.settings_digest'::text, 'global'::text, 'update'::text);
  RETURN nxt;
END $$;

DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION public.pmo_settings_digest_unsubscribe() OWNER TO pmis_definer;
  END IF;
  REVOKE ALL ON FUNCTION public.pmo_settings_digest_unsubscribe() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_settings_digest_unsubscribe() TO pmis_app;
  END IF;
END $$;
