-- Migration 5161: the blank validated rows of a generated register template are an Ops limit
-- (template.blank_rows, rows, default 300, the number the system used before, min 50 max 5000) instead of the
-- hard-coded BLANK_ROWS in templates.service.ts. Settings > Security > Limits edits it with the others
-- (reason, step-up, audit). No table, column, permission key or role.

-- The catalogue is an accumulating function: it is patched in place (anchored, idempotent), never rebuilt from an old copy, so keys other migrations added stay.
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''idempotency.max_entries''';
  entry text := E'jsonb_build_object(''key'', ''template.blank_rows'', ''group'', ''registers'', ''unit'', ''rows'', ''default'', 300, ''min'', 50, ''max'', 5000),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('template.blank_rows' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the anchor key was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

