-- REN-1c (contract 0.15.1604): the Overdue tasks list and the SLA list run through the existing scheduled export. No table, no new job, no new setting, no grant.
-- The only database change: a schedule spec may now carry `pack` 'overdue' or 'sla' (xlsx only) beside 'weekly' and 'expiry'.
-- export_schedule_save is an accumulating function (0251, 0659, 0861, 1536): patched in place, once, never redefined from an old base. The function keeps its owner and its grants.
DO $$
DECLARE def text; b text; a text;
BEGIN
  def := pg_get_functiondef('public.export_schedule_save(jsonb)'::regprocedure);
  IF position('''overdue''' IN def) = 0 THEN
    b := '(coalesce(spec ->> ''pack'', '''') NOT IN (''weekly'', ''expiry'') OR (spec ->> ''pack'' = ''expiry'' AND spec ? ''format'' AND spec ->> ''format'' IS DISTINCT FROM ''xlsx''))';
    a := '(coalesce(spec ->> ''pack'', '''') NOT IN (''weekly'', ''expiry'', ''overdue'', ''sla'') OR (spec ->> ''pack'' IN (''expiry'', ''overdue'', ''sla'') AND spec ? ''format'' AND spec ->> ''format'' IS DISTINCT FROM ''xlsx''))';
    IF (length(def) - length(replace(def, b, ''))) / length(b) <> 1 THEN RAISE EXCEPTION 'export_schedule_save: the pack check of 1536 was not found'; END IF;
    EXECUTE replace(def, b, a);
  END IF;
END $$;
