-- Migration 5163: the most records the board, map, gallery, timeline, feed and matrix layouts of a
-- register load is an Ops limit (register.board_max_rows, rows, default 2000, the number the system
-- used before, min 100 max 50000) instead of the hard-coded ALL_CAP in the web Register page.
-- Settings > Security > Limits edits it with the others (reason, step-up, audit); the page reads it
-- from GET /registers/limits (N-038 pattern). No table, column, permission key or role.

-- The catalogue is an accumulating function: it is patched in place (anchored, idempotent), never rebuilt from an old copy, so keys other migrations added stay.
DO $$
DECLARE
  d text;
  anchor text := 'jsonb_build_object(''key'', ''idempotency.max_entries''';
  entry text := E'jsonb_build_object(''key'', ''register.board_max_rows'', ''group'', ''registers'', ''unit'', ''rows'', ''default'', 2000, ''min'', 100, ''max'', 50000),\n    ';
BEGIN
  d := pg_get_functiondef('public.ops_limits_catalogue()'::regprocedure);
  IF position('register.board_max_rows' IN d) > 0 THEN RETURN; END IF;
  IF position(anchor IN d) = 0 THEN RAISE EXCEPTION 'ops_limits_catalogue(): the anchor key was not found'; END IF;
  EXECUTE replace(d, anchor, entry || anchor);
END $$;

