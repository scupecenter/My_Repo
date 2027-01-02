-- 202701021210_grid_editing_core (contract 0.15.10010, G3-1 grid editing core): the shared
-- tabular-editing foundation — one bulk_action_id per paste/fill operation in the
-- audit log (ADR 0006 item 3), and the grid_menus home for grid keys in ui.features.
--
-- VERIFIED FIRST (mandatory pre-build step): the NULL::uuid and NULL::text in the
-- registers update call are NOT bulk slots. reg_save_record(p_key, p_id, p_version,
-- p_site uuid, p_record_type text, ...) — the two NULLs are the site id and the
-- record type. There is no bulk parameter to pass through, so the id travels as a
-- transaction-local setting instead: the API sets app.bulk_action_id before the
-- save, and reg_audit reads it. No function signature changes anywhere in this
-- migration, so no owner or grant changes are needed for reg_audit / reg_save_record.
--
--   audit_log gains bulk_action_id uuid (ADR 0006 asked for this column; the
--   reader already filtered on after ->> 'bulk_action_id', which never existed
--   as a column). reg_audit() is patched IN PLACE (body only, never rebuilt):
--   it reads current_setting('app.bulk_action_id', true) and writes the column,
--   NULL when the setting is absent or not a uuid. log_audit_read() is patched
--   the same way: the bulk filter checks the column first and keeps the
--   after-fallback for rows written before this migration.
--   ui.features gains one section (patched IN PLACE, 8905 pattern):
--   grid_menus {totals: boolean (true), paste_max_cells: integer 100..100000 (5000)}
--   — the single home for grid keys (decision 13 / must-have م-2): the totals
--   switch for the org, and the paste/fill size limit (decision 16: 5,000 cells
--   by default, org-configurable). The per-device totals_row preference is
--   untouched; there is no third Display key.
-- Mirror: apps/api/prisma/migrations/202701021210_grid_editing_core/migration.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- A. The column (ADR 0006 item 3) + index. Idempotent: re-running finds it there.
ALTER TABLE public.audit_log ADD COLUMN IF NOT EXISTS bulk_action_id uuid;
CREATE INDEX IF NOT EXISTS audit_log_bulk_action_id_idx ON public.audit_log (bulk_action_id);

DO $$
DECLARE
  def text;
BEGIN
  -- B. reg_audit(): read the transaction-local bulk id and write the column.
  -- Signature unchanged (5 args); only the body is patched, so existing callers
  -- (reg_save_record create/edit, reg_new_version, reg_complete, ...) gain the
  -- link with no call-site change.
  def := pg_get_functiondef('public.reg_audit(text,uuid,jsonb,jsonb,text)'::regprocedure);
  IF position('bulk_action_id' IN def) = 0 THEN
    IF position('DECLARE r public.register_records%ROWTYPE;' IN def) = 0 THEN
      RAISE EXCEPTION 'reg_audit() has no DECLARE line to patch';
    END IF;
    IF position('INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)' IN def) = 0 THEN
      RAISE EXCEPTION 'reg_audit() has no audit INSERT to patch';
    END IF;
    def := replace(def,
      'DECLARE r public.register_records%ROWTYPE;',
      'DECLARE r public.register_records%ROWTYPE; bulk uuid;');
    def := replace(def,
      '  SELECT * INTO r FROM public.register_records WHERE id = p_record;',
      '  SELECT * INTO r FROM public.register_records WHERE id = p_record;' || chr(10) ||
      '  bulk := CASE WHEN current_setting(''app.bulk_action_id'', true) ~ ''^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'' THEN current_setting(''app.bulk_action_id'', true)::uuid ELSE NULL END;');
    def := replace(def,
      'INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id)',
      'INSERT INTO public.audit_log (action, entity_type, entity_id, site_id, region_id, before, after, reason, actor_id, bulk_action_id)');
    def := replace(def,
      'VALUES (p_action, ''register_record'', p_record::text, r.site_id, r.region_id, p_before, p_after, p_reason, public.app_actor());',
      'VALUES (p_action, ''register_record'', p_record::text, r.site_id, r.region_id, p_before, p_after, p_reason, public.app_actor(), bulk);');
    EXECUTE def;
  END IF;

  -- C. log_audit_read(): the bulk filter checks the column first; the
  -- after-fallback stays for rows written before this migration.
  def := pg_get_functiondef('public.log_audit_read(jsonb,integer)'::regprocedure);
  IF position('a.bulk_action_id::text' IN def) = 0 THEN
    IF position('a.after ->> ''bulk_action_id'' = p ->> ''bulk_action_id''' IN def) = 0 THEN
      RAISE EXCEPTION 'log_audit_read() has no bulk_action_id filter to patch';
    END IF;
    def := replace(def,
      'AND (p ->> ''bulk_action_id'' IS NULL OR a.after ->> ''bulk_action_id'' = p ->> ''bulk_action_id'')',
      'AND (p ->> ''bulk_action_id'' IS NULL OR a.bulk_action_id::text = p ->> ''bulk_action_id'' OR a.after ->> ''bulk_action_id'' = p ->> ''bulk_action_id'')');
    EXECUTE def;
  END IF;
END $$;

-- D. ui.features gains the grid_menus section (8905 in-place pattern).
DO $$
DECLARE
  def text;
  seed_marker text := '"panel": {';
  seed_add text := '"grid_menus": {"totals": true, "paste_max_cells": 5000}, ';
  list_marker text := ''') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  list_add text := ''', ''grid_menus'') THEN errs := errs || public.reg_err_item(''/sections/'' || k, ''unknown_key'', ''Unknown section.'')';
  block_marker text := '  s := p_sections -> ''panel'';';
  block_add text := $blk$  s := p_sections -> 'grid_menus';
  IF s IS NOT NULL THEN
    IF jsonb_typeof(s) <> 'object' THEN
      errs := errs || public.reg_err_item('/sections/grid_menus', 'invalid', 'An object.');
    ELSE
      FOR kk IN SELECT jsonb_object_keys(s) LOOP
        IF kk NOT IN ('totals', 'paste_max_cells') THEN errs := errs || public.reg_err_item('/sections/grid_menus/' || kk, 'unknown_key', 'Unknown key.'); END IF;
      END LOOP;
      IF s -> 'totals' IS NOT NULL AND jsonb_typeof(s -> 'totals') IS DISTINCT FROM 'boolean' THEN
        errs := errs || public.reg_err_item('/sections/grid_menus/totals', 'invalid', 'true or false.');
      END IF;
      IF s -> 'paste_max_cells' IS NOT NULL AND (jsonb_typeof(s -> 'paste_max_cells') IS DISTINCT FROM 'number' OR CASE WHEN (s ->> 'paste_max_cells') ~ '^[0-9]{3,6}$' THEN (s ->> 'paste_max_cells')::int NOT BETWEEN 100 AND 100000 ELSE true END) THEN
        errs := errs || public.reg_err_item('/sections/grid_menus/paste_max_cells', 'out_of_range', 'A whole number from 100 to 100000.');
      END IF;
    END IF;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('"grid_menus"' IN def) = 0 THEN
    IF position(seed_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_seed() has no panel section to patch'; END IF;
    EXECUTE replace(def, seed_marker, seed_add || seed_marker);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('/sections/grid_menus' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    IF position(block_marker IN def) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no panel block to patch'; END IF;
    EXECUTE replace(replace(def, list_marker, list_add), block_marker, block_add || block_marker);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['ui_features_seed()', 'ui_features_validate(jsonb)'] LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO pmis_definer', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('grid_editing_core_applied', 'workflow', NULL,
        jsonb_build_object('grid_editing_core', 'audit_log.bulk_action_id + reg_audit reads app.bulk_action_id; log_audit_read filters the column; ui.features gains grid_menus (totals, paste_max_cells)'),
        'Grid editing core (migration 10010, contract 0.15.10010).');
