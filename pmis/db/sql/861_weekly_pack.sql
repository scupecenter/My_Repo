-- Dashboard item 7 (contract 0.15.861): the executive weekly pack runs through the existing scheduled export. No table, no new job, no new setting.
-- The only database change: a schedule spec may now carry `pack` ('weekly') and `format` ('xlsx' or 'pdf') beside parts, regions and view.
-- export_schedule_save is an accumulating function (0251, 0659): patched in place, once, never redefined from an old base.
DO $$
DECLARE def text; b text; a text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure);
  IF position('''pack''' IN def) = 0 THEN
    b := 'IF k NOT IN (''parts'', ''regions'', ''view'') THEN';
    a := 'IF (p_item ? ''mail'' AND jsonb_typeof(p_item -> ''mail'') <> ''boolean'')';
    IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the spec key list was not found'; END IF;
    IF (length(def) - length(replace(def, a, ''))) / length(a) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the mail check was not found'; END IF;
    def := replace(def, b, 'IF k NOT IN (''parts'', ''regions'', ''view'', ''pack'', ''format'') THEN');
    def := replace(def, a, 'IF (spec ? ''pack'' AND spec ->> ''pack'' IS DISTINCT FROM ''weekly'')
     OR (spec ? ''format'' AND (NOT spec ? ''pack'' OR spec ->> ''format'' NOT IN (''xlsx'', ''pdf'')))
     OR (spec ? ''pack'' AND (spec ? ''parts'' OR spec ? ''view'' OR spec ? ''regions'')) THEN
    PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', public.reg_err_item(''/spec'', ''invalid'', ''The weekly pack is pack weekly with an optional format xlsx or pdf, and no parts, view or regions.'')));
  END IF;
  ' || a);
    EXECUTE def;
  END IF;
END $$;
