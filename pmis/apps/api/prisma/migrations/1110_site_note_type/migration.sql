-- E12 follow-up (migration 1110): the "note" type (long text where a person can @mention colleagues) for Site Master columns and for task inputs, the
-- two places 1100 left out (it covered register columns). Mirror: db/sql/1110_site_note_type.sql (kept identical).
-- 1. `note` joins the value types of a task input (template_task_fields.field_type) and of a Site Master column (master_columns.value_type). A note is stored
--    and checked as text (every function that lists the types text, number, date, list, yes_no is patched on its live definition, so later edits of the lists survive).
-- 2. wf_note_mentions(task, label, body, mentions): the notice for the people a saved note names. Only people who can read the site (x_user_can_read on the Sites
--    module and the task region, the check of a task comment mention, wf_add_comment) are notified; anyone else is dropped silently. No right, field rule or
--    read access changes.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE c record;
BEGIN
  FOR c IN SELECT con.conname FROM pg_constraint con WHERE con.conrelid = 'public.template_task_fields'::regclass AND con.contype = 'c' AND pg_get_constraintdef(con.oid) LIKE '%yes_no%' AND pg_get_constraintdef(con.oid) NOT LIKE '%note%' LOOP
    EXECUTE format('ALTER TABLE public.template_task_fields DROP CONSTRAINT %I', c.conname);
    ALTER TABLE public.template_task_fields ADD CONSTRAINT template_task_fields_field_type_check CHECK (field_type IN ('text', 'note', 'number', 'date', 'list', 'yes_no'));
  END LOOP;
  ALTER TABLE public.master_columns DROP CONSTRAINT IF EXISTS master_columns_value_type_chk;
  ALTER TABLE public.master_columns ADD CONSTRAINT master_columns_value_type_chk CHECK (value_type IS NULL OR value_type IN ('text', 'note', 'number', 'date', 'list', 'yes_no'));
END $$;

DO $$
DECLARE f oid; def text;
BEGIN
  FOR f IN SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
           WHERE n.nspname = 'public' AND p.prokind = 'f' AND p.prosrc LIKE '%''text'', ''number'', ''date'', ''list'', ''yes_no''%' AND p.prosrc NOT LIKE '%''note''%' LOOP
    def := pg_get_functiondef(f);
    EXECUTE replace(def, '''text'', ''number'', ''date'', ''list'', ''yes_no''', '''text'', ''note'', ''number'', ''date'', ''list'', ''yes_no''');
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION wf_note_mentions(p_task uuid, p_label text, p_body text, p_mentions uuid[]) RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE actor uuid := public.app_actor(); t public.task_instances%ROWTYPE; m uuid; done uuid[] := ARRAY[]::uuid[];
BEGIN
  IF actor IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO t FROM public.task_instances WHERE id = p_task;
  IF NOT FOUND THEN PERFORM public.wf_err('not_found', jsonb_build_object('detail', 'The task does not exist or is not visible to you.')); END IF;
  IF coalesce(btrim(p_body), '') = '' THEN RETURN 0; END IF;
  FOREACH m IN ARRAY coalesce(p_mentions, ARRAY[]::uuid[]) LOOP
    IF m <> actor AND NOT (m = ANY (done)) AND public.x_user_can_read(m, 'sites', t.region_id) THEN
      PERFORM public.wf_notify(m, 'mention', 'You were mentioned', public.wf_label(p_task) || ' / ' || left(coalesce(p_label, ''), 80) || ': ' || left(p_body, 200), p_task);
      done := done || m;
    END IF;
  END LOOP;
  IF cardinality(done) > 0 THEN
    PERFORM public.wf_audit('task_note_mention', p_task, NULL, jsonb_build_object('field', p_label, 'mentions', to_jsonb(done)), NULL);
  END IF;
  RETURN cardinality(done);
END $$;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_definer') THEN
    ALTER FUNCTION wf_note_mentions(uuid, text, text, uuid[]) OWNER TO pmis_definer;
  END IF;
  REVOKE ALL ON FUNCTION wf_note_mentions(uuid, text, text, uuid[]) FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION wf_note_mentions(uuid, text, text, uuid[]) TO pmis_app;
  END IF;
END $$;
