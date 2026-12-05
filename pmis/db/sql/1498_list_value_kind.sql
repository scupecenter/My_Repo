-- 1498_list_value_kind: a state kind (open, wait, done, late, lock) on the values of a list, so a status chip takes its colour from the kind (WH-25 follow-up).
-- Mirror: apps/api/prisma/migrations/1498_list_value_kind/migration.sql (kept byte-identical in db/sql/1498_list_value_kind.sql).
--
-- Additive, no behaviour change: the new column is nullable and NULL for every existing value, so every chip looks as it did.
--   * list_values.kind: nullable, one of open, wait, done, late, lock.
--   * list_value_json() returns it; admin_save_list_value() accepts it (the existing writer: System Admin or a delegate of fields.edit for all regions, a reason, the version,
--     one audit row). The functions are patched in place, idempotently, with an error when an anchor is missing. A value never gets a kind by itself.
--   * No new table, endpoint, grant or policy. Owner and EXECUTE of the two functions are kept by CREATE OR REPLACE.

ALTER TABLE public.list_values ADD COLUMN IF NOT EXISTS kind text;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'list_values_kind_check') THEN
    ALTER TABLE public.list_values ADD CONSTRAINT list_values_kind_check CHECK (kind IS NULL OR kind IN ('open', 'wait', 'done', 'late', 'lock'));
  END IF;
END $$;

DO $$
DECLARE
  def text;
  chk text := $blk$  IF p_patch ? 'kind' AND jsonb_typeof(p_patch -> 'kind') <> 'null' AND (jsonb_typeof(p_patch -> 'kind') <> 'string' OR (p_patch ->> 'kind') NOT IN ('open', 'wait', 'done', 'late', 'lock')) THEN
    errs := errs || public.reg_err_item('/kind', 'invalid', 'One of open, wait, done, late, lock.');
  END IF;
$blk$;
  a_colour_chk text := E'    errs := errs || public.reg_err_item(''/colour'', ''invalid'', ''A colour as #RRGGBB.'');\n  END IF;\n';
BEGIN
  def := pg_get_functiondef('public.list_value_json(public.list_values)'::regprocedure);
  IF position('''kind'', v.kind' IN def) = 0 THEN
    IF position('''colour'', v.colour,' IN def) = 0 THEN RAISE EXCEPTION 'list_value_json() has no colour key to patch'; END IF;
    EXECUTE replace(def, '''colour'', v.colour,', '''colour'', v.colour, ''kind'', v.kind,');
  END IF;

  def := pg_get_functiondef('public.admin_save_list_value(text,uuid,jsonb,text,integer)'::regprocedure);
  IF position('''kind''' IN def) = 0 THEN
    IF position('''colour'', ''is_default'', ''parent_code'') THEN' IN def) = 0
       OR position(a_colour_chk IN def) = 0
       OR position('is_active, colour, parent_value_id, is_default, updated_by)' IN def) = 0
       OR position('nullif(p_patch ->> ''colour'', ''''), v_parent, false, actor)' IN def) = 0
       OR position('      colour = CASE WHEN p_patch ? ''colour'' THEN nullif(p_patch ->> ''colour'', '''') ELSE colour END,' IN def) = 0 THEN
      RAISE EXCEPTION 'admin_save_list_value() has an anchor missing (apply 0101 first)';
    END IF;
    def := replace(def, '''colour'', ''is_default'', ''parent_code'') THEN', '''colour'', ''kind'', ''is_default'', ''parent_code'') THEN');
    def := replace(def, a_colour_chk, a_colour_chk || chk);
    def := replace(def, 'is_active, colour, parent_value_id, is_default, updated_by)', 'is_active, colour, kind, parent_value_id, is_default, updated_by)');
    def := replace(def, 'nullif(p_patch ->> ''colour'', ''''), v_parent, false, actor)', 'nullif(p_patch ->> ''colour'', ''''), nullif(p_patch ->> ''kind'', ''''), v_parent, false, actor)');
    def := replace(def, '      colour = CASE WHEN p_patch ? ''colour'' THEN nullif(p_patch ->> ''colour'', '''') ELSE colour END,',
                        E'      colour = CASE WHEN p_patch ? ''colour'' THEN nullif(p_patch ->> ''colour'', '''') ELSE colour END,\n      kind = CASE WHEN p_patch ? ''kind'' THEN nullif(p_patch ->> ''kind'', '''') ELSE kind END,');
    EXECUTE def;
  END IF;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('list_value_kind_applied', 'workflow', NULL,
        jsonb_build_object('list_values', 'kind column added (null)', 'writer', 'admin_save_list_value accepts kind'),
        'WH-25 follow-up (migration 1498): a state kind on list values, nullable, set only by an admin through the existing list value writer.');
