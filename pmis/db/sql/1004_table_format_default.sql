-- 1004_table_format_default (contract 0.15.1006, TA-8 layer 2): a shared default of the conditional formatting rules per table.
--   The guarded setting ui.features gains the section table_format {tables: {<table key>: [rule, ...]}}. A table key is the screen key of the table kit; a rule has the
--   same shape as a person's own rule (id, col, op, value, tone, scope), at most 20 per table. The screen applies the person's own list when the person has one, and this
--   default otherwise. Display only: no permission, role, grant or default of access changes, and no new right (the setting keeps its own guard, reason, If-Match, audit).
--   ui_features_seed() and ui_features_validate(jsonb) are patched IN PLACE and idempotently (never rebuilt from an old base), so every section added by other migrations stays.
-- Mirror: db/sql/1004_table_format_default.sql (kept byte-identical).

SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE
  def text;
  seed_marker text := '"charts": {';
  seed_add text := '"table_format": {"tables": {}}, "charts": {';
  list_marker text := '''records'', ''charts''';
  list_add text := '''records'', ''charts'', ''table_format''';
  block_marker text := '  s := p_sections -> ''charts'';';
  block_add text := $blk$  s := p_sections -> 'table_format';
  IF s IS NOT NULL THEN
    DECLARE tk text; rr jsonb; rk text; ok_ops constant text[] := ARRAY['gt', 'gte', 'lt', 'lte', 'eq', 'ne', 'contains', 'empty', 'notempty', 'days_past', 'days_ahead'];
    BEGIN
      IF jsonb_typeof(s) <> 'object' THEN
        errs := errs || public.reg_err_item('/sections/table_format', 'invalid', 'An object.');
      ELSE
        FOR kk IN SELECT jsonb_object_keys(s) LOOP
          IF kk NOT IN ('tables') THEN errs := errs || public.reg_err_item('/sections/table_format/' || kk, 'unknown_key', 'Unknown key.'); END IF;
        END LOOP;
        IF s -> 'tables' IS NOT NULL THEN
          IF jsonb_typeof(s -> 'tables') <> 'object' THEN
            errs := errs || public.reg_err_item('/sections/table_format/tables', 'invalid', 'An object of tables, each a list of rules.');
          ELSIF (SELECT count(*) FROM jsonb_object_keys(s -> 'tables')) > 200 THEN
            errs := errs || public.reg_err_item('/sections/table_format/tables', 'out_of_range', 'At most 200 tables.');
          ELSE
            FOR tk IN SELECT jsonb_object_keys(s -> 'tables') LOOP
              IF tk !~ '^[A-Za-z0-9_.:/-]{1,80}$' THEN
                errs := errs || public.reg_err_item('/sections/table_format/tables', 'invalid', 'A table key is 1 to 80 letters, digits or . _ : / -.');
              ELSIF jsonb_typeof(s -> 'tables' -> tk) <> 'array' THEN
                errs := errs || public.reg_err_item('/sections/table_format/tables/' || tk, 'invalid', 'A list of rules.');
              ELSIF jsonb_array_length(s -> 'tables' -> tk) > 20 THEN
                errs := errs || public.reg_err_item('/sections/table_format/tables/' || tk, 'out_of_range', 'At most 20 rules per table.');
              ELSE
                FOR rr IN SELECT x FROM jsonb_array_elements(s -> 'tables' -> tk) x LOOP
                  IF jsonb_typeof(rr) <> 'object' THEN
                    errs := errs || public.reg_err_item('/sections/table_format/tables/' || tk, 'invalid', 'A rule is an object.');
                    CONTINUE;
                  END IF;
                  FOR rk IN SELECT jsonb_object_keys(rr) LOOP
                    IF rk NOT IN ('id', 'col', 'op', 'value', 'tone', 'scope') THEN errs := errs || public.reg_err_item('/sections/table_format/tables/' || tk, 'unknown_key', 'Unknown key in a rule.'); END IF;
                  END LOOP;
                  IF jsonb_typeof(rr -> 'id') IS DISTINCT FROM 'string' OR char_length(rr ->> 'id') NOT BETWEEN 1 AND 40
                     OR jsonb_typeof(rr -> 'col') IS DISTINCT FROM 'string' OR char_length(rr ->> 'col') NOT BETWEEN 1 AND 80
                     OR (rr ->> 'op') IS NULL OR NOT (rr ->> 'op') = ANY (ok_ops)
                     OR (rr ->> 'tone') IS NULL OR (rr ->> 'tone') NOT IN ('red', 'amber', 'green', 'blue', 'grey')
                     OR (rr -> 'scope' IS NOT NULL AND (rr ->> 'scope') NOT IN ('cell', 'row')) THEN
                    errs := errs || public.reg_err_item('/sections/table_format/tables/' || tk, 'invalid', 'A rule needs an id, a column, a condition, a colour (red, amber, green, blue or grey) and cell or row.');
                  ELSIF (rr ->> 'op') NOT IN ('empty', 'notempty')
                        AND (rr -> 'value' IS NULL OR jsonb_typeof(rr -> 'value') NOT IN ('string', 'number') OR (jsonb_typeof(rr -> 'value') = 'string' AND ((rr ->> 'value') = '' OR char_length(rr ->> 'value') > 120))) THEN
                    errs := errs || public.reg_err_item('/sections/table_format/tables/' || tk, 'invalid', 'This condition needs a value (text up to 120 characters, or a number).');
                  END IF;
                END LOOP;
              END IF;
            END LOOP;
          END IF;
        END IF;
      END IF;
    END;
  END IF;

$blk$;
  n int;
BEGIN
  def := pg_get_functiondef('public.ui_features_seed()'::regprocedure);
  IF position('table_format' IN def) = 0 THEN
    n := (length(def) - length(replace(def, seed_marker, ''))) / length(seed_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_seed(): the charts seed anchor was found % times', n; END IF;
    EXECUTE replace(def, seed_marker, seed_add);
  END IF;

  def := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('table_format' IN def) = 0 THEN
    n := (length(def) - length(replace(def, list_marker, ''))) / length(list_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the section list tail was found % times', n; END IF;
    n := (length(def) - length(replace(def, block_marker, ''))) / length(block_marker);
    IF n <> 1 THEN RAISE EXCEPTION 'ui_features_validate(): the charts check was found % times', n; END IF;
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
