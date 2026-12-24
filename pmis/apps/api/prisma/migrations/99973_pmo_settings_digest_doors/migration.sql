-- 99973_pmo_settings_digest_doors: the write doors of the weekly PMO settings
-- digest (C2-6, migration 10361). The digest service wrote the settings row
-- and the notification rows directly as the app role; the settings write is
-- refused (the row changes only through an audited door, as every other
-- settings surface does) and notification rows are created only by definer
-- functions (app_grants revokes the app role's INSERT on notifications), so
-- saving the digest settings, unsubscribing and sending all failed. Three
-- definer doors, nothing else:
--   1. pmo_settings_digest_save(value, reason, version): the settings save.
--      System Admin or a delegation covering admin.settings edit for all
--      regions (calc_require_admin, as admin_save_setting of 9640), a reason,
--      the registered value rule (settings_validate_value) plus the digest
--      shape, If-Match on the stored version, one audit row
--      pmo_settings_digest_update, settings_changed_emit.
--   2. pmo_settings_digest_unsubscribe(): a board member opts out without an
--      admin. It adds only the caller to `unsubscribed` (the caller must be
--      a recipient, or already out, in which case it is a no-op), bumps the
--      version and audits pmo_settings_digest_unsubscribe. Nothing else can
--      change through it.
--   3. pmo_settings_digest_send(recipients, channel, title, body, link):
--      one notification row per recipient (kind pmo_settings_digest, module
--      pmo, the channel the admin chose), written by the definer so the
--      policy gate, the personal layer and the mail trigger govern it as
--      every other notice. Admin-gated like the save; returns how many rows
--      were written.
-- Numbered 99973 (verified free on this tree and in the reservations
-- registry) so it sorts after 10361/9640/9912 and the 99972 wiring, and
-- before the 9997 policy sweep and the 9998 definer patch, in lexicographic
-- migration order on a fresh database. No table, no permission key, no
-- default change: the digest stays off until an admin enables it.
-- Mirror: db/sql/99973_pmo_settings_digest_doors.sql (byte-identical).

CREATE OR REPLACE FUNCTION pmo_settings_digest_save(p_value jsonb, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cur jsonb; cur_version integer; err jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  PERFORM public.calc_require_reason(p_reason);
  err := public.settings_validate_value('pmo.settings_digest', p_value);
  IF err IS NOT NULL THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', err));
  END IF;
  IF jsonb_typeof(p_value -> 'version') <> 'number' OR (p_value ->> 'version') !~ '^[0-9]+$'
     OR jsonb_typeof(p_value -> 'enabled') <> 'boolean'
     OR jsonb_typeof(p_value -> 'day') <> 'number' OR (p_value ->> 'day') !~ '^[0-6]$'
     OR coalesce(p_value ->> 'time', '') !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
     OR coalesce(p_value ->> 'channel', '') NOT IN ('in_app', 'email')
     OR jsonb_typeof(p_value -> 'recipients') <> 'array' OR jsonb_array_length(p_value -> 'recipients') > 200
     OR jsonb_typeof(p_value -> 'unsubscribed') <> 'array' OR jsonb_array_length(p_value -> 'unsubscribed') > 200
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value -> 'recipients') x
                 WHERE x !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$')
     OR EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_value -> 'unsubscribed') x
                 WHERE x !~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$') THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/value', 'invalid', 'The digest settings value does not have the declared shape.')));
  END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.settings_digest' FOR UPDATE;
  cur := coalesce(cur, '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb);
  cur_version := CASE WHEN jsonb_typeof(cur -> 'version') = 'number' THEN (cur ->> 'version')::integer ELSE 1 END;
  IF p_version IS NOT NULL AND p_version <> cur_version THEN PERFORM public.wf_err('precondition_failed'); END IF;
  IF (p_value ->> 'version')::integer <> cur_version + 1 THEN PERFORM public.wf_err('precondition_failed'); END IF;
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.settings_digest', p_value,
          'Weekly summary of PMO settings changes for the portfolio board (C2-6).', actor, clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('pmo_settings_digest_update', 'setting', 'pmo.settings_digest', cur, p_value, btrim(p_reason));
  PERFORM public.settings_changed_emit('pmo.settings_digest', 'global', 'update');
  RETURN p_value;
END $$;

CREATE OR REPLACE FUNCTION pmo_settings_digest_unsubscribe() RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid := public.app_actor(); cur jsonb; cur_version integer; nxt jsonb;
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT value INTO cur FROM public.settings WHERE key = 'pmo.settings_digest' FOR UPDATE;
  cur := coalesce(cur, '{"version": 1, "enabled": false, "day": 1, "time": "09:00", "channel": "in_app", "recipients": [], "unsubscribed": []}'::jsonb);
  IF coalesce(cur -> 'unsubscribed', '[]'::jsonb) @> to_jsonb(ARRAY[actor::text]) THEN
    RETURN cur;
  END IF;
  IF NOT (coalesce(cur -> 'recipients', '[]'::jsonb) @> to_jsonb(ARRAY[actor::text])) THEN
    RAISE EXCEPTION 'only a board member on the digest recipient list can unsubscribe' USING ERRCODE = 'insufficient_privilege';
  END IF;
  cur_version := CASE WHEN jsonb_typeof(cur -> 'version') = 'number' THEN (cur ->> 'version')::integer ELSE 1 END;
  nxt := jsonb_set(cur, '{unsubscribed}',
           coalesce(CASE WHEN jsonb_typeof(cur -> 'unsubscribed') = 'array' THEN cur -> 'unsubscribed' ELSE '[]'::jsonb END, '[]'::jsonb)
             || to_jsonb(actor::text));
  nxt := jsonb_set(nxt, '{version}', to_jsonb(cur_version + 1));
  INSERT INTO public.settings (key, value, description, updated_by, updated_at)
  VALUES ('pmo.settings_digest', nxt,
          'Weekly summary of PMO settings changes for the portfolio board (C2-6).', actor, clock_timestamp())
  ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = EXCLUDED.updated_at;
  PERFORM public.log_audit_write('pmo_settings_digest_unsubscribe', 'setting', 'pmo.settings_digest', cur, nxt,
    'Board member unsubscribed from the PMO settings digest.');
  PERFORM public.settings_changed_emit('pmo.settings_digest', 'global', 'update');
  RETURN nxt;
END $$;

CREATE OR REPLACE FUNCTION pmo_settings_digest_send(p_recipients uuid[], p_channel text, p_title text, p_body text, p_link text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE n integer := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.calc_require_admin('admin.settings', true);
  IF coalesce(p_channel, '') NOT IN ('in_app', 'email')
     OR p_title IS NULL OR btrim(p_title) = '' OR char_length(p_title) > 500
     OR coalesce(cardinality(p_recipients), 0) > 200 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/recipients', 'invalid', 'A channel, a title and at most 200 recipients.')));
  END IF;
  IF EXISTS (SELECT 1 FROM unnest(coalesce(p_recipients, ARRAY[]::uuid[])) r
              WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = r AND u.deleted_at IS NULL)) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors',
      public.reg_err_item('/recipients', 'not_found', 'A recipient is not a user of this system.')));
  END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  SELECT r, p_channel::public."NotifyChannel", 'pmo_settings_digest', btrim(p_title), p_body, p_link, 'pmo'
    FROM unnest(coalesce(p_recipients, ARRAY[]::uuid[])) r;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n;
END $$;

GRANT SELECT, INSERT, UPDATE ON public.settings TO pmis_definer;
GRANT SELECT ON public.settings_registry, public.users TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['pmo_settings_digest_save(jsonb,text,integer)',
                           'pmo_settings_digest_unsubscribe()',
                           'pmo_settings_digest_send(uuid[],text,text,text,text)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    FOREACH f IN ARRAY ARRAY['pmo_settings_digest_save(jsonb,text,integer)',
                             'pmo_settings_digest_unsubscribe()',
                             'pmo_settings_digest_send(uuid[],text,text,text,text)'] LOOP
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_app', f);
    END LOOP;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('pmo_settings_digest_doors_applied', 'workflow', NULL,
        jsonb_build_object('migration', 99973,
          'note', 'The digest settings save, the board-member unsubscribe and the digest send write through definer doors (admin-gated save and send, self-only unsubscribe, audited); the app role writes no settings or notification row directly.'),
        'PMO settings digest doors (migration 99973): audited definer doors for the digest settings, unsubscribe and send.');
