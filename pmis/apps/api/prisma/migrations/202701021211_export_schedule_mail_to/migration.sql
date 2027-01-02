-- 202701021211_export_schedule_mail_to: FT-16, scheduled email of the dashboard pack to chosen people. Additive: one reader function and in-place patches of three existing schedule functions;
-- no table, no trigger (the trigger budget is not touched), no grant on data, no SMTP or job change. Mirror: apps/api/prisma/migrations/202701021211_export_schedule_mail_to/migration.sql (byte-identical).
-- SAFE TO REPEAT.
--
-- WHAT. A scheduled export of the executive weekly pack (spec.pack = weekly, 0861) may carry `mail_to`: up to 20 different active people. When the pack is done, each of them gets one
-- plain mail (kind export_ready, English and Arabic, no file and no figures in it) that links to the live dashboard. They read it behind their own sign-in with their own rights and
-- region rules, so the mail leaks nothing. The owner's own `mail` flag is unchanged and separate. A failed run mails nobody but the owner (if `mail` is on).
-- Recipients are for the weekly pack only: the file of any other export stays behind its owner's sign-in and a link to it would be useless to someone else (422).
-- Off by default: an empty or missing mail_to sends nothing, and an unattended run still needs the system switch export.unattended (0659).
--   1. export_schedule_people(jsonb): the id, name and employee id of the active people in a mail_to list (so the form can show chips); empty for NULL.
--   2. export_schedule_save: accepts and checks mail_to (patched in place, once).
--   3. export_schedules_json: returns mail_to_people beside the item (patched in place, once).
--   4. export_schedules_due_unattended: returns mail_to to the hourly job (patched in place, once).

CREATE OR REPLACE FUNCTION export_schedule_people(p_ids jsonb) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF p_ids IS NULL OR jsonb_typeof(p_ids) <> 'array' THEN RETURN '[]'::jsonb; END IF;
  RETURN coalesce((SELECT jsonb_agg(jsonb_build_object('id', u.id, 'display_name', u.display_name, 'employee_id', u.employee_id) ORDER BY u.display_name, u.id)
                     FROM public.users u WHERE u.status = 'active' AND u.id::text IN (SELECT jsonb_array_elements_text(p_ids))), '[]'::jsonb);
END $$;

DO $$
DECLARE def text; a text; b text; c text; v text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure);
  IF position('mail_to' IN def) = 0 THEN
    a := '''mail'', ''unattended'') THEN';
    b := '''unattended'', coalesce((p_item ->> ''unattended'')::boolean, false),';
    c := 'IF (p_item ? ''mail'' AND jsonb_typeof(p_item -> ''mail'') <> ''boolean'')';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the key list was not found'; END IF;
    IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the item object was not found'; END IF;
    IF (length(def) - length(replace(def, c, ''))) / length(c) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the mail check was not found'; END IF;
    v := E'IF p_item ? ''mail_to'' THEN\n'
      || E'    IF jsonb_typeof(p_item -> ''mail_to'') <> ''array'' OR jsonb_array_length(p_item -> ''mail_to'') > 20 THEN\n'
      || E'      PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/mail_to'', ''invalid'', ''A list of at most 20 different people.'')));\n'
      || E'    END IF;\n'
      || E'    IF EXISTS (SELECT 1 FROM jsonb_array_elements(p_item -> ''mail_to'') e WHERE jsonb_typeof(e) <> ''string'' OR (e #>> ''{}'') !~ ''^[0-9a-fA-F-]{36}$'')\n'
      || E'       OR (SELECT count(DISTINCT lower(e #>> ''{}'')) FROM jsonb_array_elements(p_item -> ''mail_to'') e) <> jsonb_array_length(p_item -> ''mail_to'') THEN\n'
      || E'      PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/mail_to'', ''invalid'', ''A list of at most 20 different people.'')));\n'
      || E'    END IF;\n'
      || E'    IF jsonb_array_length(p_item -> ''mail_to'') > 0 AND coalesce(p_item #>> ''{spec,pack}'', '''') <> ''weekly'' THEN\n'
      || E'      PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/mail_to'', ''invalid'', ''Recipients are for the weekly pack only.'')));\n'
      || E'    END IF;\n'
      || E'    IF EXISTS (SELECT 1 FROM jsonb_array_elements_text(p_item -> ''mail_to'') e WHERE NOT EXISTS (SELECT 1 FROM public.users u WHERE u.id = e::uuid AND u.status = ''active'')) THEN\n'
      || E'      PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/mail_to'', ''invalid'', ''Every recipient must be an active person.'')));\n'
      || E'    END IF;\n'
      || E'  END IF;\n  ';
    def := replace(def, a, '''mail'', ''unattended'', ''mail_to'') THEN');
    def := replace(def, b, b || E'\n    ''mail_to'', coalesce(p_item -> ''mail_to'', ''[]''::jsonb),');
    def := replace(def, c, v || c);
    EXECUTE def;
  END IF;

  def := pg_get_functiondef('public.export_schedules_json()'::regprocedure);
  IF position('mail_to_people' IN def) = 0 THEN
    a := '''next_due_at'', public.export_schedule_next(';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'export_schedules_json: the next_due_at anchor was not found'; END IF;
    EXECUTE replace(def, a, '''mail_to_people'', public.export_schedule_people(x -> ''mail_to''),' || E'\n      ' || a);
  END IF;

  def := pg_get_functiondef('public.export_schedules_due_unattended()'::regprocedure);
  IF position('mail_to' IN def) = 0 THEN
    a := '''mail'', coalesce((x ->> ''mail'')::boolean, false),';
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'export_schedules_due_unattended: the mail anchor was not found'; END IF;
    EXECUTE replace(def, a, a || ' ''mail_to'', coalesce(x -> ''mail_to'', ''[]''::jsonb),');
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION export_schedule_people(jsonb) OWNER TO sham_definer;
  REVOKE ALL ON FUNCTION export_schedule_people(jsonb) FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION export_schedule_people(jsonb) TO sham_definer;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN GRANT EXECUTE ON FUNCTION export_schedule_people(jsonb) TO sham_app; END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('export_schedule_mail_to_applied', 'workflow', NULL, jsonb_build_object('functions', ARRAY['export_schedule_save', 'export_schedules_json', 'export_schedules_due_unattended', 'export_schedule_people']),
        'FT-16 (migration 8048): the weekly pack schedule can mail up to 20 people a link to the live dashboard.');
