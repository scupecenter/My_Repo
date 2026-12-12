-- 1169_automation_adapters: the three actions of the automation rule builder that sit on mechanisms of other changes. Mirror: db/sql/1169_automation_adapters.sql
-- (kept identical to prisma/migrations/1169_automation_adapters/migration.sql).
--
-- Each function is the one-record form of what an existing mechanism already does, so the builder adds no new way to write:
--   automation_notify             : one in-app notice to the person who owns the record (its creator or its ball in court), as the personal alert rules (0838) do.
--                                   The insert goes through the personal notification preferences trigger (0582) like every other notice.
--   automation_set_field          : fills ONE EMPTY field of a record still in entry, as the close-fills rules (0772) do: never an overwrite, never an approved
--                                   record, audited.
--   automation_propose_version    : writes the proposal of an existing link trigger (0629) for ONE approved source record and tells the entry holders, as the daily
--                                   run of the link triggers does. It never writes the target record; a holder makes the new version.
-- Needs 0629, 0772 and 0838. No table, no grant, no role and no permission is changed; the caller must be signed in and see the record's region.

CREATE OR REPLACE FUNCTION automation_notify(p_record uuid, p_recipient text, p_title text, p_body text) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; uid uuid; t text := btrim(coalesce(p_title, '')); b text := btrim(coalesce(p_body, ''));
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_recipient NOT IN ('creator', 'ball_in_court') THEN RAISE EXCEPTION 'recipient is creator or ball_in_court' USING ERRCODE = 'check_violation'; END IF;
  IF char_length(t) NOT BETWEEN 1 AND 120 OR char_length(b) NOT BETWEEN 1 AND 500 THEN RAISE EXCEPTION 'the title is 1 to 120 characters and the text 1 to 500' USING ERRCODE = 'check_violation'; END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record;
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.reg_require_grant(rec.register_key, rec.region_id, 'view');
  uid := CASE p_recipient WHEN 'creator' THEN rec.created_by ELSE rec.ball_in_court_user_id END;
  IF uid IS NULL OR NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = uid AND u.status = 'active' AND u.deleted_at IS NULL AND NOT u.is_break_glass) THEN RETURN 0; END IF;
  IF EXISTS (SELECT 1 FROM public.notifications n WHERE n.user_id = uid AND n.kind = 'alert_rule' AND n.title = t AND n.link = '/registers/' || rec.register_key AND n.read_at IS NULL AND n.body = b) THEN RETURN 0; END IF;
  INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
  VALUES (uid, 'in_app', 'alert_rule', t, b, '/registers/' || rec.register_key, (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = rec.register_key));
  RETURN 1;
END $$;

CREATE OR REPLACE FUNCTION automation_set_field(p_record uuid, p_field text, p_value jsonb) RETURNS boolean
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE rec public.register_records%ROWTYPE; ftype text;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_field IS NULL OR p_field !~ '^[a-z][a-z0-9_]{0,40}$' THEN RAISE EXCEPTION 'the field code is not valid' USING ERRCODE = 'check_violation'; END IF;
  IF p_value IS NULL OR p_value = 'null'::jsonb OR jsonb_typeof(p_value) NOT IN ('string', 'number', 'boolean') OR char_length(p_value::text) > 1000 THEN
    RAISE EXCEPTION 'the value is one text, number or true/false of at most 1000 characters' USING ERRCODE = 'check_violation';
  END IF;
  SELECT * INTO rec FROM public.register_records WHERE id = p_record FOR UPDATE;
  IF NOT FOUND OR NOT public.app_region_check(rec.region_id) THEN RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found'; END IF;
  SELECT f.field_type INTO ftype FROM public.register_fields f WHERE f.register_key = rec.register_key AND f.code = p_field AND NOT f.derived LIMIT 1;
  IF ftype IS NULL THEN RAISE EXCEPTION 'the register has no such field, or it is a derived field' USING ERRCODE = 'check_violation'; END IF;
  IF rec.state <> 'entry' THEN RETURN false; END IF;                 -- only a record still in entry; an approved record is never written
  IF coalesce(rec.data ->> p_field, '') <> '' THEN RETURN false; END IF;                   -- empty fields only, never an overwrite
  -- Use the ordinary edit door: grants, holder, locks, type/list validation, version and all downstream recalculations apply.
  PERFORM public.reg_save_record(rec.register_key, rec.id, rec.version, NULL::uuid, NULL::text, jsonb_build_object(p_field, p_value), NULL::jsonb, NULL::uuid, false);
  PERFORM public.log_audit_write('automation_set_field', 'register_record', rec.id::text, jsonb_build_object(p_field, rec.data -> p_field), jsonb_build_object(p_field, p_value),
            'filled by an automation rule (empty field only)', rec.site_id, rec.region_id);
  RETURN true;
END $$;

CREATE OR REPLACE FUNCTION automation_propose_version(p_trigger uuid, p_source uuid) RETURNS integer
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE t record; r record; h record; src_region integer; n integer := 0;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT x.id, x.register_key, x.field_code, x.target_field, k.target_register INTO t FROM public.link_triggers x
    JOIN public.register_links k ON k.register_key = x.register_key AND k.field_code = x.field_code AND k.is_active WHERE x.id = p_trigger AND x.enabled;
  IF NOT FOUND THEN RAISE EXCEPTION 'the link trigger does not exist or is off' USING ERRCODE = 'no_data_found'; END IF;
  SELECT s.region_id INTO src_region FROM public.register_records s WHERE s.id = p_source AND s.register_key = t.register_key;
  IF NOT FOUND OR NOT public.app_region_check(src_region) THEN RAISE EXCEPTION 'the record does not exist or is not visible to you' USING ERRCODE = 'no_data_found'; END IF;
  PERFORM public.reg_require_grant(t.register_key, src_region, 'view');
  FOR r IN SELECT * FROM public.link_trigger_pending(t.id) q WHERE q.source_record = p_source LIMIT 1 LOOP
    INSERT INTO public.link_trigger_proposals (trigger_id, source_record, target_entity, target_record, target_register, target_field, before_value, after_value)
    VALUES (t.id, r.source_record, r.target_entity, r.target_record, r.target_register, t.target_field, r.before_value, r.after_value) ON CONFLICT (trigger_id, source_record) DO NOTHING;
    IF FOUND THEN
      n := 1;
      FOR h IN SELECT DISTINCT e.user_id FROM public.reg_entry_holders(r.target_register, r.target_region) e LOOP
        IF NOT EXISTS (SELECT 1 FROM public.notifications x WHERE x.user_id = h.user_id AND x.kind = 'alert_rule' AND x.link = '/link-proposals' AND x.read_at IS NULL
                         AND x.title = 'Proposed update from a linked record') THEN
          INSERT INTO public.notifications (user_id, channel, kind, title, body, link, module_key)
          VALUES (h.user_id, 'in_app', 'alert_rule', 'Proposed update from a linked record',
                  'A linked record changed. Review the proposed new version of ' || coalesce(r.target_code, r.target_register) || ' (' || t.target_field || ').', '/link-proposals',
                  (SELECT d.module_key FROM public.register_definitions d WHERE d.register_key = r.target_register));
        END IF;
      END LOOP;
      PERFORM public.log_audit_write('automation_propose_version', 'link_trigger', t.id::text, NULL,
                jsonb_build_object('source_record', p_source, 'target_register', r.target_register, 'target_field', t.target_field), 'proposal only, no record changed', NULL::uuid, src_region);
    END IF;
  END LOOP;
  RETURN n;
END $$;

DO $$
BEGIN
  ALTER FUNCTION automation_notify(uuid, text, text, text) OWNER TO pmis_definer;
  ALTER FUNCTION automation_set_field(uuid, text, jsonb) OWNER TO pmis_definer;
  ALTER FUNCTION automation_propose_version(uuid, uuid) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_notify(uuid, text, text, text), automation_set_field(uuid, text, jsonb), automation_propose_version(uuid, uuid) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_notify(uuid, text, text, text), automation_set_field(uuid, text, jsonb), automation_propose_version(uuid, uuid) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION automation_notify(uuid, text, text, text), automation_set_field(uuid, text, jsonb), automation_propose_version(uuid, uuid) TO pmis_app;
  END IF;
END $$;

GRANT SELECT ON public.register_records, public.register_fields, public.register_definitions, public.users, public.link_triggers, public.register_links TO pmis_definer;
GRANT SELECT, INSERT ON public.link_trigger_proposals TO pmis_definer;
GRANT INSERT ON public.notifications TO pmis_definer;
GRANT SELECT, UPDATE (data) ON public.register_records TO pmis_definer;
