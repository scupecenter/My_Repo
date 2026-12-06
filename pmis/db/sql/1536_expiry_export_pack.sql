-- REN-1 item 3 (contract 0.15.1536): the Expiry list runs through the existing scheduled export. No table, no new job, no new setting, no grant.
-- The only database change: a schedule spec may now carry `pack` 'expiry' (xlsx only) beside 'weekly'.
-- export_schedule_save is an accumulating function (0251, 0659, 0861): patched in place, once, never redefined from an old base.
DO $$
DECLARE def text; b text; a text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure);
  IF position('''expiry''' IN def) = 0 THEN
    b := '(spec ? ''pack'' AND spec ->> ''pack'' IS DISTINCT FROM ''weekly'')';
    a := '(spec ? ''pack'' AND (coalesce(spec ->> ''pack'', '''') NOT IN (''weekly'', ''expiry'') OR (spec ->> ''pack'' = ''expiry'' AND spec ? ''format'' AND spec ->> ''format'' IS DISTINCT FROM ''xlsx'')))';
    IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the pack check was not found'; END IF;
    def := replace(def, b, a);
    EXECUTE def;
  END IF;
END $$;
