-- 99957_pmo_settings_digest_door (C2-6 repair): the audited write doors of the weekly PMO
-- settings digest. Mirror: db/sql/99957_pmo_settings_digest_door.sql (kept byte-identical).
--
-- WHY. The digest service (10361) wrote its settings row and its notification rows with direct
-- INSERTs as the application role. Both tables refuse that by design: settings changes only
-- through audited definer doors (the settings engine, 9640) and notification rows are created
-- only by definer functions (0031, unified in 4919), so every digest settings save and every
-- send failed at the table grants. This carrier adds the two doors the feature needs and
-- nothing wider:
--   pmo_settings_digest_save(value, reason, self_unsubscribe): an admin.settings editor saves
--     the whole value (version must advance by one); a board member may only add themselves
--     to unsubscribed, with every other field unchanged, enforced here against the stored row.
--   pmo_settings_digest_notify(recipients, channel, title, body, link): an admin.settings
--     editor inserts the digest notification rows (in_app or email channel) for the recipients.
-- Both doors audit (save) or kind-check (notify) exactly like the paths they replace, the
-- settings row gains the guarded-keys triplet every protected key has, and the registry row
-- names the save door as its owner door. No new permission, table, key or default.
-- Renumbered from 99978 to 99957 on 2026-12-24: 99978 is
-- zero_code_starters_portfolios_default on main. 99957 verified free on main
-- e4176e56915a, in the reservations registry, and among the active carriers
-- checked since 2026-12-23; it sorts after 4919/9640/9912/10361 (every
-- function and table it touches exists) and before the 9997 RLS sweep and
-- the 9998 definer patch in lexicographic order.

CREATE OR REPLACE FUNCTION public.pmo_settings_digest_save(p_value jsonb, p_reason text, p_self_unsubscribe boolean)
RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  actor uuid := public.app_actor();
  before jsonb;
  expected jsonb;
BEGIN
  IF actor IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_value IS NULL OR jsonb_typeof(p_value) <> 'object'
     OR NOT (p_value ?& ARRAY['version','enabled','day','time','channel','recipients','unsubscribed'])
     OR jsonb_typeof(p_value -> 'version') <> 'number'
     OR jsonb_typeof(p_value -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'day') <> 'number'
     OR (p_value ->> 'day')::int NOT BETWEEN 0 AND 6
     OR (p_value ->> 'time') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR (p_value ->> 'channel') NOT IN ('in_app', 'email')
     OR jsonb_typeof(p_value -> 'recipients') <> 'array'
     OR jsonb_typeof(p_value -> 'unsubscribed') <> 'array'
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value -> 'recipients') e
                 WHERE jsonb_typeof(e) <> 'string'
                    OR (e #>> '{}') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_value -> 'unsubscribed') e
                 WHERE jsonb_typeof(e) <> 'string'
                    OR (e #>> '{}') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') THEN
    RAISE EXCEPTION 'pmo settings digest: the value is not a valid digest settings object'
      USING ERRCODE = 'check_violation';
  END IF;
  SELECT value INTO before FROM public.settings WHERE key = 'pmo.settings_digest' FOR UPDATE;
  before := coalesce(before,
    '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb);
  IF coalesce(p_self_unsubscribe, false) THEN
    IF NOT ((before -> 'recipients') @> jsonb_build_array(actor::text)
            OR (before -> 'unsubscribed') @> jsonb_build_array(actor::text)) THEN
      RAISE EXCEPTION 'pmo settings digest: only a board member may unsubscribe themselves'
        USING ERRCODE = 'insufficient_privilege';
    END IF;
    expected := jsonb_set(before, '{version}', to_jsonb((before ->> 'version')::int + 1));
    IF NOT ((before -> 'unsubscribed') @> jsonb_build_array(actor::text)) THEN
      expected := jsonb_set(expected, '{unsubscribed}',
                            (before -> 'unsubscribed') || jsonb_build_array(actor::text));
    END IF;
    IF p_value <> expected THEN
      RAISE EXCEPTION 'pmo settings digest: unsubscribing may only add the caller to unsubscribed'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSE
    PERFORM public.calc_require_admin('admin.settings', true);
    IF (p_value ->> 'version')::int <> (before ->> 'version')::int + 1 THEN
      RAISE EXCEPTION 'pmo settings digest: the version must advance by one from the stored value'
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.settings_digest', p_value,
          'Weekly summary of PMO settings changes for the portfolio board (C2-6).',
          actor, clock_timestamp())
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('pmo_settings_digest_update', 'setting', 'pmo.settings_digest',
                                 before, p_value, btrim(p_reason));
  PERFORM public.settings_changed_emit('pmo.settings_digest', 'global', 'update');
  RETURN p_value;
END $$;

CREATE OR REPLACE FUNCTION public.pmo_settings_digest_notify(p_recipients jsonb, p_channel text,
                                                             p_title text, p_body text, p_link text)
RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE n integer;
BEGIN
  IF public.app_actor() IS NULL THEN
    RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege';
  END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF p_channel NOT IN ('in_app', 'email') OR p_title IS NULL OR btrim(p_title) = ''
     OR p_recipients IS NULL OR jsonb_typeof(p_recipients) <> 'array'
     OR jsonb_array_length(p_recipients) > 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_recipients) e
                 WHERE jsonb_typeof(e) <> 'string'
                    OR (e #>> '{}') !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') THEN
    RAISE EXCEPTION 'pmo settings digest: the notification request is not valid'
      USING ERRCODE = 'check_violation';
  END IF;
  PERFORM public.notify_kind_checked('pmo_settings_digest');
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  SELECT (e #>> '{}')::uuid, p_channel::public."NotifyChannel", 'pmo_settings_digest',
         btrim(p_title), p_body, p_link, 'pmo'
    FROM jsonb_array_elements(p_recipients) e;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

-- The guarded-keys triplet: the digest settings row changes only through the door above.
DROP TRIGGER IF EXISTS b_settings_pmo_settings_digest ON public.settings;
DROP TRIGGER IF EXISTS b_settings_pmo_settings_digest_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_pmo_settings_digest_delete ON public.settings;
CREATE TRIGGER b_settings_pmo_settings_digest BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'pmo.settings_digest') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_settings_digest_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.settings_digest' OR NEW.key = 'pmo.settings_digest')
  EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_pmo_settings_digest_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'pmo.settings_digest') EXECUTE FUNCTION public.settings_guarded_keys();

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'pmo_settings_digest_save(jsonb,text,boolean)',
    'pmo_settings_digest_notify(jsonb,text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_settings_digest_save(jsonb,text,boolean),
      public.pmo_settings_digest_notify(jsonb,text,text,text,text) TO pmis_app;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.pmo_settings_digest_save(jsonb,text,boolean),
      public.pmo_settings_digest_notify(jsonb,text,text,text,text) TO sham_app;
  END IF;
  GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
  GRANT INSERT ON public.notifications TO pmis_definer;
  IF to_regclass('public.settings_registry') IS NOT NULL THEN
    EXECUTE $reg$
      UPDATE public.settings_registry
         SET owner_door = 'pmo_settings_digest_save', updated_at = now()
       WHERE key = 'pmo.settings_digest'
    $reg$;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_digest_door_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99957, 'setting', 'pmo.settings_digest'),
        'C2-6 repair (migration 99957): the digest settings and notification writes move behind audited definer doors; direct application-role writes to settings/notifications stay refused.');
