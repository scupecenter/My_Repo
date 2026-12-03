-- Migration 2776: the most records the board, map, gallery, timeline, feed and matrix layouts of a
-- register load is an Ops limit (register.board_max_rows, rows, default 2000, the number the system
-- used before, min 100 max 50000) instead of the hard-coded ALL_CAP in the web Register page.
-- Settings > Security > Limits edits it with the others (reason, step-up, audit); the page reads it
-- from GET /registers/limits (N-038 pattern). No table, column, permission key or role.

CREATE OR REPLACE FUNCTION ops_limits_catalogue() RETURNS jsonb
LANGUAGE sql IMMUTABLE SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT jsonb_build_array(
    jsonb_build_object('key', 'session.idle_hours',        'group', 'sessions', 'unit', 'hours',   'default', 8,      'min', 1,   'max', 24),
    jsonb_build_object('key', 'session.absolute_hours',    'group', 'sessions', 'unit', 'hours',   'default', 12,     'min', 1,   'max', 72),
    jsonb_build_object('key', 'stepup.seconds',            'group', 'sessions', 'unit', 'seconds', 'default', 300,    'min', 30,  'max', 3600),
    jsonb_build_object('key', 'assignments.max_rows',      'group', 'rows',     'unit', 'rows',    'default', 2000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'import.max_rows',           'group', 'rows',     'unit', 'rows',    'default', 2000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'master_import.max_rows',    'group', 'rows',     'unit', 'rows',    'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'register_import.max_rows',  'group', 'rows',     'unit', 'rows',    'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'register.board_max_rows',  'group', 'registers','unit', 'rows',    'default', 2000,  'min', 100, 'max', 50000),
    jsonb_build_object('key', 'prefill.max_rows',          'group', 'rows',     'unit', 'rows',    'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'prefill.max_sites',         'group', 'rows',     'unit', 'sites',   'default', 5000,   'min', 100, 'max', 50000),
    jsonb_build_object('key', 'export.max_rows',           'group', 'exports',  'unit', 'rows',    'default', 100000, 'min', 1000, 'max', 1000000),
    jsonb_build_object('key', 'export.download_days',   'group', 'exports',  'unit', 'days',    'default', 7,      'min', 1,   'max', 30),
    jsonb_build_object('key', 'template.blank_rows',     'group', 'registers','unit', 'rows',    'default', 300,    'min', 50,  'max', 5000),
    jsonb_build_object('key', 'idempotency.max_entries',   'group', 'exports',  'unit', 'entries', 'default', 5000,   'min', 500,  'max', 100000),
    jsonb_build_object('key', 'login.ip_attempts', 'group', 'sessions', 'unit', 'attempts', 'default', 10, 'min', 3, 'max', 100),
    jsonb_build_object('key', 'login.ip_window_seconds', 'group', 'sessions', 'unit', 'seconds', 'default', 900, 'min', 60, 'max', 86400),
    jsonb_build_object('key', 'login.ip_base_seconds', 'group', 'sessions', 'unit', 'seconds', 'default', 2, 'min', 1, 'max', 60),
    jsonb_build_object('key', 'login.ip_max_seconds', 'group', 'sessions', 'unit', 'seconds', 'default', 60, 'min', 5, 'max', 3600),
    jsonb_build_object('key', 'login.identifier_attempts', 'group', 'sessions', 'unit', 'attempts', 'default', 5, 'min', 3, 'max', 50))
$$;
