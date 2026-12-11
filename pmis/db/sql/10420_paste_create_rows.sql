-- 10420_paste_create_rows: a paste that runs past the loaded rows creates the missing rows (C3-5, contract 0.15.10420).
-- Mirror: db/sql/10420_paste_create_rows.sql (kept identical to prisma/migrations/10420_paste_create_rows/migration.sql).
--
-- WHAT THIS CHANGES.
--   1. Table `register_bulk_operations`: one row per bulk register operation (here: paste-create), the single auditable unit of the
--      operation. `reg_save_record` writes one audit row per created record and takes no bulk id, so the link between the records of
--      one paste is this row: `bulk_action_id` (one per paste, client-generated), the register, the kind, the actor, the counts and
--      the outcome. No RLS change; granted like the other register tables (pmis_definer).
--   2. Display defaults (`table.display`, Settings > Screens > Tables): two new optional keys, `paste_create` (default false: a paste
--      that runs past the loaded rows creates rows only when the organisation switched it on) and `paste_create_max_rows` (default 500,
--      1..500: the most rows one paste may create). `table_display_seed()` and `admin_set_table_display` change in place, idempotently,
--      on the same framework as `rangeedit` (0832) and `select_all_max` (0852): an older client that does not send the keys keeps
--      working and the missing keys read as the seed. No table, no new route, no permission change.
-- Decisions (rule 3, recorded): undo of a paste-create VOIDS the created records (never deletes them); a row whose required fields stay
-- empty after the column defaults is rejected with a reason, never created half-filled; a paste of more than 5,000 cells is refused whole.

CREATE TABLE IF NOT EXISTS public.register_bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bulk_action_id uuid NOT NULL UNIQUE,
  register_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paste_create')),
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  rows_created integer NOT NULL DEFAULT 0 CHECK (rows_created >= 0),
  rows_rejected integer NOT NULL DEFAULT 0 CHECK (rows_rejected >= 0),
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'partial', 'failed'))
);
ALTER TABLE public.register_bulk_operations OWNER TO pmis_definer;
REVOKE ALL ON TABLE public.register_bulk_operations FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE public.register_bulk_operations TO pmis_definer;
CREATE INDEX IF NOT EXISTS register_bulk_operations_register_idx ON public.register_bulk_operations (register_key, created_at DESC);

DO $$
DECLARE def text; a1 text := '"rangeedit": true, "select_all_max": 2000}'; b1 text := '"rangeedit": true, "select_all_max": 2000, "paste_create": false, "paste_create_max_rows": 500}';
BEGIN
  def := pg_get_functiondef('public.table_display_seed()'::regprocedure);
  IF position('paste_create' IN def) = 0 THEN
    IF position(a1 IN def) > 0 THEN
      def := replace(def, a1, b1);
    ELSIF position('"rangeedit": true}' IN def) > 0 THEN
      def := replace(def, '"rangeedit": true}', '"rangeedit": true, "paste_create": false, "paste_create_max_rows": 500}');
    ELSE
      RAISE EXCEPTION 'table_display_seed: the rangeedit anchor (0832) was not found';
    END IF;
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; marker text;
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('paste_create' IN def) = 0 THEN
    IF position(', ''rangeedit'', ''select_all_max'') THEN' IN def) > 0 THEN
      def := replace(def, ', ''rangeedit'', ''select_all_max'') THEN', ', ''rangeedit'', ''select_all_max'', ''paste_create'', ''paste_create_max_rows'') THEN');
    ELSIF position(', ''rangeedit'') THEN' IN def) > 0 THEN
      def := replace(def, ', ''rangeedit'') THEN', ', ''rangeedit'', ''paste_create'', ''paste_create_max_rows'') THEN');
    ELSE
      RAISE EXCEPTION 'admin_set_table_display: the defaults key list has no rangeedit/select_all_max anchor to extend';
    END IF;
    marker := 'IF d ? ''rangeedit'' AND jsonb_typeof(d -> ''rangeedit'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/rangeedit'', ''invalid'', ''true or false.''); END IF;';
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'admin_set_table_display: the rangeedit validation anchor (0832) was not found';
    END IF;
    def := replace(def, marker, marker ||
      ' IF d ? ''paste_create'' AND jsonb_typeof(d -> ''paste_create'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/paste_create'', ''invalid'', ''true or false.''); END IF;' ||
      ' IF d ? ''paste_create_max_rows'' AND (jsonb_typeof(d -> ''paste_create_max_rows'') IS DISTINCT FROM ''number'' OR (d ->> ''paste_create_max_rows'') !~ ''^[0-9]+$'' OR (d ->> ''paste_create_max_rows'')::int NOT BETWEEN 1 AND 500) THEN errs := errs || public.reg_err_item(''/defaults/paste_create_max_rows'', ''invalid'', ''A whole number from 1 to 500.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('paste_create_rows_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'paste_create', 'default', false, 'table_display_key_2', 'paste_create_max_rows', 'default', 500),
        'A paste that runs past the loaded rows creates the missing rows (migration 10420, contract 0.15.10420).');
