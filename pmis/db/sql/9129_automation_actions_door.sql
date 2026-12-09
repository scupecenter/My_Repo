-- 9129_automation_actions_door (P-H4): automation_run_record_actions writes record rows (assign, transition, fill, create) as the definer, so the application
-- role must not call it directly: it runs only from alert_rule_notify (owner pmis_definer, called by the signed automation job). EXECUTE is withdrawn from
-- pmis_app (repeated in db/sql/app_grants.sql), and a transition can only reach a path state (entry, in_review).
-- alert_rule_notify is re-granted to pmis_app here: 8856 (DROP OWNED BY pmis_app) revokes the grant 8201 issued, so this migration,
-- which runs after 8856, restores it (the application role is the notifier the signed alert_rules job calls through).
-- Same family as 9121 (#3427), #3471 and #1789: no other function of those PRs is touched here. Mirror: db/sql/9129_automation_actions_door.sql (identical).

CREATE OR REPLACE FUNCTION automation_run_record_actions(p_rule_id uuid, p_rule_code text, p_actions jsonb, p_period text, p_target text)
RETURNS text[] LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE a jsonb; t text; done text[] := '{}'; rec public.register_records; n integer; new_id uuid; to_st text;
BEGIN
  -- grant-gate: internal step of alert_rule_notify, the signed alert_rules job door (its body checks the job context); EXECUTE is
  -- held by pmis_definer alone and withdrawn from pmis_app below and in db/sql/app_grants.sql, so no application session reaches it.
  IF p_target ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    SELECT * INTO rec FROM public.register_records WHERE id = p_target::uuid AND is_current;
  END IF;
  FOR a IN SELECT * FROM jsonb_array_elements(coalesce(p_actions, '[]'::jsonb)) LOOP
    t := a ->> 'type';
    CONTINUE WHEN t NOT IN ('assign','transition','create','fill') OR NOT public.automation_action_enabled(t);
    BEGIN
      n := 0; new_id := NULL;
      IF t = 'assign' AND rec.id IS NOT NULL THEN
        UPDATE public.register_records SET ball_in_court_user_id = (a ->> 'user_id')::uuid, updated_at = now()
         WHERE id = rec.id AND EXISTS (SELECT 1 FROM public.users u WHERE u.id = (a ->> 'user_id')::uuid AND u.status = 'active' AND u.deleted_at IS NULL);
        GET DIAGNOSTICS n = ROW_COUNT;
      ELSIF t = 'transition' AND rec.id IS NOT NULL THEN
        -- 9129: only a path state (entry, in_review) is ever written; approved, rejected, closed and the like are reached by the approval engine alone. 'review' is the workflow level kind; the stored record state is 'in_review' (014, register_records_state_check)
        to_st := CASE WHEN a ->> 'to_state' = 'review' THEN 'in_review' ELSE a ->> 'to_state' END;
        UPDATE public.register_records SET state = to_st, level_opened_at = now(), updated_at = now()
         WHERE id = rec.id AND state IN ('entry','in_review') AND state <> to_st AND to_st IN ('entry','in_review') AND voided_at IS NULL;
        GET DIAGNOSTICS n = ROW_COUNT;
      ELSIF t = 'fill' AND rec.id IS NOT NULL THEN
        UPDATE public.register_records SET data = coalesce(data, '{}'::jsonb) || jsonb_build_object(a ->> 'field', a -> 'value'),
               version = version + 1, updated_at = now()
         WHERE id = rec.id AND EXISTS (SELECT 1 FROM public.register_fields f
           WHERE f.register_key = rec.register_key AND f.code = a ->> 'field' AND f.is_active AND NOT f.derived);
        GET DIAGNOSTICS n = ROW_COUNT;
      ELSIF t = 'create' THEN
        IF EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = a ->> 'register_key' AND d.is_active)
           AND NOT EXISTS (SELECT 1 FROM jsonb_object_keys(coalesce(a -> 'fields', '{}'::jsonb)) k
             WHERE NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = a ->> 'register_key' AND f.code = k AND f.is_active AND NOT f.derived)) THEN
          INSERT INTO public.register_records (entity_id, register_key, record_type, site_id, region_id, is_global, is_current, state, created_by, data, source)
          VALUES (gen_random_uuid(), a ->> 'register_key', nullif(a ->> 'record_type', ''), rec.site_id, rec.region_id,
                  rec.site_id IS NULL, true, 'entry', NULL, coalesce(a -> 'fields', '{}'::jsonb), 'automation')
          RETURNING id INTO new_id;
          n := 1;
        END IF;
      END IF;
      IF n > 0 THEN
        done := array_append(done, t);
        PERFORM public.log_audit_write('automation_action', 'alert_rule', p_rule_id::text, NULL,
          jsonb_build_object('type', t, 'period', p_period, 'target', p_target, 'created_record_id', new_id),
          left('automatic, rule ' || p_rule_code, 2000));
      END IF;
    EXCEPTION WHEN OTHERS THEN
      PERFORM public.log_system_write('warn', 'automation', 'alert rule record action failed',
        jsonb_build_object('rule_id', p_rule_id, 'type', t, 'error', left(SQLERRM, 200)), NULL, NULL);
    END;
  END LOOP;
  RETURN done;
END $$;

DO $$
BEGIN
  ALTER FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) TO pmis_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    REVOKE EXECUTE ON FUNCTION automation_run_record_actions(uuid, text, jsonb, text, text) FROM pmis_app;
    GRANT EXECUTE ON FUNCTION alert_rule_notify(uuid, text, text, integer, jsonb, jsonb, text, text) TO pmis_app;
  END IF;
END $$;
