-- 9621_external_integrations_calendar: calendar registers as a connector kind (off by default).
-- Mirror: db/sql/9621_external_integrations_calendar.sql (kept identical to prisma/migrations/9621_external_integrations_calendar/migration.sql).
--
-- One integration engine: calendar is a connector registration only in this carrier — kind, config
-- and secret in the shared external-integrations settings, registered in the connector registry
-- (#3862). It owns NO message/calendar store here: delivery belongs to the calendar engine and
-- inbound events to that engine's doors, so no parallel table is created. A System Admin enables
-- it in Settings > Security > Integrations; enabling needs its config (service check) and secret.
-- Additive and safe to repeat, in any order with the other kind migrations: the settings-kind
-- CHECK is rebuilt additively and ext_settings_json() / ext_setting_save() are patched from
-- pg_get_functiondef() (9611 style), so no kind added by another migration is ever dropped.

-- The settings-kind CHECK, rebuilt additively: every kind already allowed stays allowed, 'calendar' is added.
DO $$
DECLARE
  old_def text;
  kinds text[] := ARRAY['scim', 'esign', 'erp', 'jira', 'release'];
  c record;
  m text[];
BEGIN
  SELECT pg_get_constraintdef(oid) INTO old_def FROM pg_constraint
   WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
     AND pg_get_constraintdef(oid) LIKE '%scim%' LIMIT 1;
  IF old_def IS NOT NULL THEN
    FOR m IN SELECT regexp_matches(old_def, '''([a-z_]+)''', 'g') LOOP
      IF NOT (m[1] = ANY(kinds)) THEN kinds := kinds || m[1]; END IF;
    END LOOP;
    FOR c IN SELECT conname FROM pg_constraint
     WHERE conrelid = 'public.ext_integration_settings'::regclass AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%scim%' LOOP
      EXECUTE format('ALTER TABLE public.ext_integration_settings DROP CONSTRAINT %I', c.conname);
    END LOOP;
  END IF;
  IF NOT ('calendar' = ANY(kinds)) THEN kinds := kinds || 'calendar'; END IF;
  EXECUTE format('ALTER TABLE public.ext_integration_settings ADD CONSTRAINT ext_integration_settings_kind_check CHECK (kind IN (%s))',
    (SELECT string_agg(quote_literal(k), ', ') FROM unnest(kinds) AS k));
END $$;

-- ext_settings_json(): add ('calendar', 8) to the kind list (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_settings_json()'::regprocedure);
  IF position('''calendar''' IN d) = 0 THEN
    IF position('(''release'', 5)' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_settings_json: the release entry to patch was not found';
    END IF;
    EXECUTE replace(d, '(''release'', 5)', '(''release'', 5), (''calendar'', 8)');
  END IF;
END $$;

-- ext_setting_save(): accept 'calendar' (patched from the live definition, 9611 style).
DO $$
DECLARE d text;
BEGIN
  d := pg_get_functiondef('public.ext_setting_save(text,boolean,jsonb,text,boolean,text)'::regprocedure);
  IF position('''calendar''' IN d) = 0 THEN
    IF position('(''scim'', ''esign'', ''erp'', ''jira'', ''release'')' IN d) = 0 THEN
      RAISE EXCEPTION 'ext_setting_save: the kind list to patch was not found';
    END IF;
    EXECUTE replace(d, '(''scim'', ''esign'', ''erp'', ''jira'', ''release'')',
      '(''scim'', ''esign'', ''erp'', ''jira'', ''release'', ''calendar'')');
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('external_integrations_calendar_applied', 'workflow', NULL,
        jsonb_build_object('setting', 'external_integrations_calendar', 'registration_only', true, 'owner_engine', 'calendar'),
        'External integration kind calendar registered, no own store (migration 9621).');
