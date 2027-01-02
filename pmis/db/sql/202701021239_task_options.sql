-- 202701021239_task_options (AUD-WF-03-DEFAULT-START-TE-MOS and AUD-WF-07-COMMENT-EDIT-15MIN). Mirror: apps/api/prisma/migrations/202701021239_task_options/migration.sql (byte-identical).
--
-- Two workflow story rules (docs/spec/stories-workflow.md) that the engine did not implement, both behind one Settings switch (Settings > Workflow > Task options), both OFF by default:
--   1. WF-03: "the default start date is today (or the TE MOS date for D6)". With `d6_start_from_te_mos` on, wf_start prefills the start of task D6 (TE installation) with the actual
--      date of task D5 (TE MOS) of the same site when it has one that is not in the future; otherwise today. An explicit start date is never replaced, and the import paths that pass one are unchanged.
--   2. WF-07: "comments cannot be edited after 15 minutes and cannot be deleted". With `comment_edit_minutes` above 0, the author of a comment may change its text for that many minutes
--      (1 to 1440; 15 is the story's number) through the new door comment_edit. Only the author, never a rejection note, never after the window. The comment keeps its time and gets `edited_at`;
--      the old and the new text are in the audit row `comment_edit`. Nobody is notified again, mentions are unchanged, and a comment is still never deleted.
-- The setting `workflow.task_options` changes only through admin_set_task_options (System Admin, reason, If-Match, audited `task_options_update`).
-- Adds a column, a reader, a writer, one door and a default-date helper; wf_start is patched in place. No table, no grant on data beyond UPDATE of the two comment columns, no permission key.
SELECT set_config('app.region_ids', '*', true);

ALTER TABLE public.comments ADD COLUMN IF NOT EXISTS edited_at timestamptz;
GRANT UPDATE (body, edited_at) ON public.comments TO sham_definer;
GRANT SELECT, INSERT, UPDATE ON public.settings TO sham_definer;

INSERT INTO public.settings (key, value, description, updated_at)
VALUES ('workflow.task_options', '{"d6_start_from_te_mos": false, "comment_edit_minutes": 0}'::jsonb,
        'AUD-WF-03 and AUD-WF-07: the D6 default start from the TE MOS date, and the minutes a comment can be edited (0 = never). Changed only through admin_set_task_options.', now())
ON CONFLICT (key) DO NOTHING;

DROP TRIGGER IF EXISTS b_settings_task_options ON public.settings;
DROP TRIGGER IF EXISTS b_settings_task_options_update ON public.settings;
DROP TRIGGER IF EXISTS b_settings_task_options_delete ON public.settings;
CREATE TRIGGER b_settings_task_options BEFORE INSERT ON public.settings FOR EACH ROW
  WHEN (NEW.key = 'workflow.task_options') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_task_options_update BEFORE UPDATE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'workflow.task_options' OR NEW.key = 'workflow.task_options') EXECUTE FUNCTION public.settings_guarded_keys();
CREATE TRIGGER b_settings_task_options_delete BEFORE DELETE ON public.settings FOR EACH ROW
  WHEN (OLD.key = 'workflow.task_options') EXECUTE FUNCTION public.settings_guarded_keys();

-- The stored value, made safe: a wrong shape reads as the default (both off).
CREATE OR REPLACE FUNCTION public.task_options_value() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE v jsonb; m int := 0;
BEGIN
  SELECT value INTO v FROM public.settings WHERE key = 'workflow.task_options';
  IF v IS NULL OR jsonb_typeof(v) <> 'object' THEN v := '{}'::jsonb; END IF;
  IF jsonb_typeof(v -> 'comment_edit_minutes') = 'number' THEN
    IF (v ->> 'comment_edit_minutes') ~ '^[0-9]{1,4}$' THEN
      IF (v ->> 'comment_edit_minutes')::int <= 1440 THEN m := (v ->> 'comment_edit_minutes')::int; END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object(
    'd6_start_from_te_mos', CASE WHEN jsonb_typeof(v -> 'd6_start_from_te_mos') = 'boolean' THEN (v ->> 'd6_start_from_te_mos')::boolean ELSE false END,
    'comment_edit_minutes', m);
END $$;

CREATE OR REPLACE FUNCTION public.task_options_state() RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE s public.settings%ROWTYPE;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  SELECT * INTO s FROM public.settings WHERE key = 'workflow.task_options';
  RETURN public.task_options_value() || jsonb_build_object(
    'updated_at', CASE WHEN s.key IS NULL THEN 'null'::jsonb ELSE to_jsonb(s.updated_at) END,
    'updated_by', coalesce(public.wfe_user_ref(s.updated_by), 'null'::jsonb),
    'version', public.settings_etag('workflow.task_options'),
    'can_edit', coalesce(public.app_actor_is_system_admin(), false));
END $$;

CREATE OR REPLACE FUNCTION public.admin_set_task_options(p_d6 boolean, p_minutes integer, p_reason text, p_version integer DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE cur jsonb; res jsonb; before jsonb; clean jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  IF NOT coalesce(public.app_actor_is_system_admin(), false) THEN
    PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only a System Admin changes the task options.'));
  END IF;
  PERFORM public.calc_require_reason(p_reason);
  IF p_d6 IS NULL THEN PERFORM public.wfe_err1('/d6_start_from_te_mos', 'required', 'Say whether the D6 start date follows the TE MOS date.'); END IF;
  IF p_minutes IS NULL OR p_minutes < 0 OR p_minutes > 1440 THEN
    PERFORM public.wfe_err1('/comment_edit_minutes', 'invalid', 'A whole number of minutes from 0 (no editing) to 1440.');
  END IF;
  clean := jsonb_build_object('d6_start_from_te_mos', p_d6, 'comment_edit_minutes', p_minutes);
  INSERT INTO public.settings (key, value, description, updated_at)
  VALUES ('workflow.task_options', '{"d6_start_from_te_mos": false, "comment_edit_minutes": 0}'::jsonb,
          'AUD-WF-03 and AUD-WF-07: the D6 default start from the TE MOS date, and the minutes a comment can be edited (0 = never). Changed only through admin_set_task_options.', now())
  ON CONFLICT (key) DO NOTHING;
  PERFORM 1 FROM public.settings WHERE key = 'workflow.task_options' FOR UPDATE;
  cur := public.task_options_state();
  IF p_version IS NOT NULL AND p_version <> (cur ->> 'version')::integer THEN PERFORM public.wf_err('precondition_failed'); END IF;
  before := public.task_options_value();
  IF before = clean THEN
    PERFORM public.wf_err('invalid_transition', jsonb_build_object('detail', 'These are already the task options in force.'));
  END IF;
  UPDATE public.settings SET value = clean, updated_by = public.app_actor(), updated_at = clock_timestamp() WHERE key = 'workflow.task_options';
  res := public.task_options_state();
  PERFORM public.log_audit_write('task_options_update', 'setting', 'workflow.task_options', before, clean, btrim(p_reason));
  RETURN res;
END $$;

-- WF-03: the start date a task is given when the caller names none. Today, except D6 with the option on: the actual date of D5 (TE MOS) of the same site, when it is set and not in the future.
CREATE OR REPLACE FUNCTION public.wf_default_start(p_task uuid) RETURNS date
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE today date := public.cal_today(); d date;
BEGIN
  IF NOT (public.task_options_value() ->> 'd6_start_from_te_mos')::boolean THEN RETURN today; END IF;
  SELECT d5.actual_date INTO d
    FROM public.task_instances t
    JOIN public.task_definitions td ON td.id = t.task_def_id AND td.code = 'D6'
    JOIN public.task_instances d5 ON d5.site_id = t.site_id AND d5.actual_date IS NOT NULL
    JOIN public.task_definitions td5 ON td5.id = d5.task_def_id AND td5.code = 'D5'
   WHERE t.id = p_task
   ORDER BY d5.actual_date DESC LIMIT 1;
  IF d IS NULL OR d > today OR d < DATE '2020-01-01' THEN RETURN today; END IF;
  RETURN d;
END $$;

-- wf_start (latest 084/0085): the default start comes from wf_default_start. Patched in place from the stored definition; anchored, idempotent.
DO $$
DECLARE def text; anchor text := 'd date := coalesce(p_start, public.cal_today())'; swapped text := 'd date := coalesce(p_start, public.wf_default_start(p_task))';
BEGIN
  def := pg_get_functiondef('public.wf_start(uuid, integer, date)'::regprocedure);
  IF position(swapped IN def) > 0 THEN RETURN; END IF;
  IF position(anchor IN def) = 0 THEN RAISE EXCEPTION 'wf_start: the default start anchor was not found (5157)'; END IF;
  EXECUTE replace(def, anchor, swapped);
END $$;

-- WF-07: edit the text of an own comment inside the window of the setting.
CREATE OR REPLACE FUNCTION public.comment_edit(p_comment uuid, p_body text) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE actor uuid; c public.comments%ROWTYPE; mins int := (public.task_options_value() ->> 'comment_edit_minutes')::int; nb text := btrim(coalesce(p_body, ''));
BEGIN
  actor := public.comment_visible(p_comment);
  SELECT * INTO c FROM public.comments WHERE id = p_comment FOR UPDATE;
  IF c.author_id <> actor THEN PERFORM public.wf_err('action_forbidden', jsonb_build_object('detail', 'Only the author can edit a comment.')); END IF;
  IF mins = 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'Editing comments is switched off in Settings.')); END IF;
  IF c.is_rejection_note THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A rejection note cannot be edited.')); END IF;
  IF now() > c.created_at + make_interval(mins => mins) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'A comment can be edited for ' || mins || ' minutes after it is written; that time has passed.'));
  END IF;
  IF nb = '' THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('detail', 'The comment is empty.')); END IF;
  IF nb = c.body THEN RETURN jsonb_build_object('id', c.id, 'body', c.body, 'edited_at', c.edited_at); END IF;
  UPDATE public.comments SET body = nb, edited_at = now() WHERE id = p_comment;
  PERFORM public.log_audit_write('comment_edit', 'comment', p_comment::text, jsonb_build_object('body', c.body), jsonb_build_object('body', nb), NULL);
  RETURN jsonb_build_object('id', p_comment, 'body', nb, 'edited_at', now());
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['task_options_value()', 'task_options_state()', 'admin_set_task_options(boolean,integer,text,integer)', 'wf_default_start(uuid)', 'comment_edit(uuid,text)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO sham_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO sham_definer', f);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    GRANT EXECUTE ON FUNCTION public.task_options_state(), public.admin_set_task_options(boolean, integer, text, integer), public.comment_edit(uuid, text) TO sham_app;
  END IF;
END $$;
