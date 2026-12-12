-- 10424_paste_headers_preview: copy with headers, multiple ranges, paste preview and header matching (C3-3, contract 0.15.10424).
-- Mirror: db/sql/10424_paste_headers_preview.sql (kept identical to prisma/migrations/10424_paste_headers_preview/migration.sql).
--
-- WHAT THIS CHANGES.
--   1. Table `register_paste_mappings`: one person's saved paste column mapping for one register and source
--      (source header -> field code, or null to skip that column). Read and written only by its owner through
--      the paste-mappings endpoints; no other person's mapping is ever read.
--   2. Table `register_bulk_operations`: one row per bulk register operation (here: a header-matched paste, a
--      fill down or a cut), the single auditable unit of the operation under one bulk_action_id, next to the
--      per-record audit rows the record updates write. Created here when it does not exist yet and its kind
--      check widened when it does, so either merge order with the sibling grid migrations works; re-running
--      this migration is a no-op. No RLS change; granted like the other register tables (pmis_definer).
--   3. Display defaults (`table.display`, Settings > Screens > Tables): three new optional keys,
--      `paste_preview_mandatory` (default true: a large paste shows its mapping and errors before writing),
--      `paste_preview_threshold` (default 100, 1..5000: the cell count above which the preview is mandatory)
--      and `paste_header_matching` (default true: pasted headers match columns by name, fuzzy and with
--      Arabic/English synonyms). `table_display_seed()` and `admin_set_table_display` change in place,
--      idempotently, on the same framework as `rangeedit` (0832) and `select_all_max` (0852): an older client
--      that does not send the keys keeps working and the missing keys read as the seed.
-- Decisions (rule 3, recorded): the preview is mandatory above 100 cells by default and always opens when a
-- column is unmatched or refused; a computed/derived or locked column is never a paste target; a frozen
-- (locked) record's cells are shown skipped in the preview; a paste over 5,000 cells is refused whole;
-- copy is a read (view and zones only) and carries the visible translated column names, never internal codes.

CREATE TABLE IF NOT EXISTS public.register_paste_mappings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  register_key text NOT NULL,
  source_label text NOT NULL DEFAULT '',
  mapping jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(mapping) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, register_key, source_label)
);
ALTER TABLE public.register_paste_mappings OWNER TO pmis_definer;
REVOKE ALL ON TABLE public.register_paste_mappings FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.register_paste_mappings TO pmis_definer;

CREATE TABLE IF NOT EXISTS public.register_bulk_operations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  bulk_action_id uuid NOT NULL UNIQUE,
  register_key text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('paste_create', 'paste_headers', 'fill_down', 'fill_selection', 'cut')),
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
DECLARE con text;
BEGIN
  SELECT conname INTO con FROM pg_constraint
  WHERE conrelid = 'public.register_bulk_operations'::regclass AND contype = 'c'
    AND pg_get_constraintdef(oid) LIKE '%kind%'
    AND pg_get_constraintdef(oid) NOT LIKE '%paste_headers%';
  IF con IS NOT NULL THEN
    EXECUTE format('ALTER TABLE public.register_bulk_operations DROP CONSTRAINT %I', con);
    ALTER TABLE public.register_bulk_operations
      ADD CONSTRAINT register_bulk_operations_kind_check
      CHECK (kind IN ('paste_create', 'paste_headers', 'fill_down', 'fill_selection', 'cut'));
  END IF;
END $$;

DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.table_display_seed()'::regprocedure);
  IF position('paste_preview_mandatory' IN def) = 0 THEN
    IF position('"rangeedit": true' IN def) = 0 THEN
      RAISE EXCEPTION 'table_display_seed: the rangeedit anchor (0832) was not found';
    END IF;
    def := replace(def, '"rangeedit": true',
      '"rangeedit": true, "paste_preview_mandatory": true, "paste_preview_threshold": 100, "paste_header_matching": true');
    EXECUTE def;
  END IF;
END $$;

DO $$
DECLARE def text; marker text;
BEGIN
  def := pg_get_functiondef('public.admin_set_table_display(jsonb,text,integer)'::regprocedure);
  IF position('paste_preview_mandatory' IN def) = 0 THEN
    IF position(', ''paste_create'', ''paste_create_max_rows'') THEN' IN def) > 0 THEN
      def := replace(def, ', ''paste_create'', ''paste_create_max_rows'') THEN',
        ', ''paste_create'', ''paste_create_max_rows'', ''paste_preview_mandatory'', ''paste_preview_threshold'', ''paste_header_matching'') THEN');
    ELSIF position(', ''rangeedit'', ''select_all_max'') THEN' IN def) > 0 THEN
      def := replace(def, ', ''rangeedit'', ''select_all_max'') THEN',
        ', ''rangeedit'', ''select_all_max'', ''paste_preview_mandatory'', ''paste_preview_threshold'', ''paste_header_matching'') THEN');
    ELSIF position(', ''rangeedit'') THEN' IN def) > 0 THEN
      def := replace(def, ', ''rangeedit'') THEN',
        ', ''rangeedit'', ''paste_preview_mandatory'', ''paste_preview_threshold'', ''paste_header_matching'') THEN');
    ELSE
      RAISE EXCEPTION 'admin_set_table_display: the defaults key list has no rangeedit anchor to extend';
    END IF;
    marker := 'IF d ? ''rangeedit'' AND jsonb_typeof(d -> ''rangeedit'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/rangeedit'', ''invalid'', ''true or false.''); END IF;';
    IF position(marker IN def) = 0 THEN
      RAISE EXCEPTION 'admin_set_table_display: the rangeedit validation anchor (0832) was not found';
    END IF;
    def := replace(def, marker, marker ||
      ' IF d ? ''paste_preview_mandatory'' AND jsonb_typeof(d -> ''paste_preview_mandatory'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/paste_preview_mandatory'', ''invalid'', ''true or false.''); END IF;' ||
      ' IF d ? ''paste_preview_threshold'' AND (jsonb_typeof(d -> ''paste_preview_threshold'') IS DISTINCT FROM ''number'' OR (d ->> ''paste_preview_threshold'') !~ ''^[0-9]+$'' OR (d ->> ''paste_preview_threshold'')::int NOT BETWEEN 1 AND 5000) THEN errs := errs || public.reg_err_item(''/defaults/paste_preview_threshold'', ''invalid'', ''A whole number from 1 to 5000.''); END IF;' ||
      ' IF d ? ''paste_header_matching'' AND jsonb_typeof(d -> ''paste_header_matching'') IS DISTINCT FROM ''boolean'' THEN errs := errs || public.reg_err_item(''/defaults/paste_header_matching'', ''invalid'', ''true or false.''); END IF;');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('paste_headers_preview_applied', 'workflow', NULL,
        jsonb_build_object('table_display_key', 'paste_preview_mandatory', 'default', true,
                           'table_display_key_2', 'paste_preview_threshold', 'default', 100,
                           'table_display_key_3', 'paste_header_matching', 'default', true),
        'Copy with headers, multiple ranges, paste preview and header matching (migration 10424, contract 0.15.10424).');
