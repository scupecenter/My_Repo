-- Table text alignment gets a third value, `end` (contract 0.15.4990). The Display option `align` of the table standard (setting `table.display`, Settings > Screens >
-- Tables, and the personal choice in the Layout panel) took `start` or `center`. It now also takes `end` (the right edge in English, the left edge in Arabic). The
-- option moves the text of the data rows and of the column headers together, as `center` already did. Additive: no table, no new function, no permission change.
-- admin_set_table_display is changed in place and idempotently; a stored `start` or `center` reads as before.

DO $$
DECLARE def text;
  a1 text := 'NOT IN (''start'', ''center'') THEN';
  a2 text := '''start or center.''';
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('''end''' IN def) = 0 THEN
    IF position(a1 IN def) = 0 OR position(a2 IN def) = 0 THEN RAISE EXCEPTION 'admin_set_table_display: the align anchors (0148) were not found'; END IF;
    def := replace(def, a1, 'NOT IN (''start'', ''center'', ''end'') THEN');
    def := replace(def, a2, '''start, center or end.''');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('table_align_end_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'align', 'values', jsonb_build_array('start', 'center', 'end')),
        'Table text alignment takes end as well as start and center (migration 4990, contract 0.15.4990).');
