-- 1365_dash_default_widths (contract 0.15.1365, DB-R): the default card width and section headings for everyone, in Settings > Dashboard.
-- Mirror: db/sql/1365_dash_default_widths.sql (kept identical).
--
-- The global layout of each tab (setting dashboard.settings, F20) lists the cards in order and the hidden ones. A tab now may also carry `half` (the cards shown at half width)
-- and `sections` ({card code: heading}), with the same rules as the personal layout of 1290: card codes of the catalogue, no code twice in `half`, at most 20 headings of 1 to 60
-- characters. They apply to everyone who has no layout of their own; a personal layout wins as before, and Reset returns to this default.
--
-- The save function stores the tabs as given and the reader returns them as stored, so only the validation changes. admin_save_dashboard_settings() is patched by its stored text
-- (as 0959 and 1360 do), never replaced whole; owner and grants stay. Idempotent: an already patched text is left alone. It raises when the text has not the expected shape.
-- Additive: a tab without half and sections reads and saves exactly as before.
DO $$
DECLARE def text; new_def text; anchor text; blk text;
BEGIN
  def := pg_get_functiondef('public.admin_save_dashboard_settings(jsonb,text,integer)'::regprocedure);
  IF position('DB-R default widths' IN def) > 0 THEN RETURN; END IF;
  anchor := E'  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err(''validation_failed'', jsonb_build_object(''errors'', errs)); END IF;\n\n  before := cur';
  IF position(anchor IN def) = 0 OR (length(def) - length(replace(def, anchor, ''))) <> length(anchor) THEN
    RAISE EXCEPTION '1365_dash_default_widths: admin_save_dashboard_settings() text has not the expected shape';
  END IF;
  blk := $blk$  -- DB-R default widths: optional half and sections of each tab
  IF jsonb_typeof(p_config -> 'tabs') = 'object' THEN
    FOREACH tab IN ARRAY ARRAY['pmo', 'cw', 'te'] LOOP
      tb := p_config -> 'tabs' -> tab;
      IF jsonb_typeof(tb) = 'object' THEN
        IF tb ? 'half' THEN
          IF jsonb_typeof(tb -> 'half') IS DISTINCT FROM 'array' OR jsonb_array_length(tb -> 'half') > 60 THEN
            errs := errs || public.reg_err_item('/tabs/' || tab || '/half', 'invalid', 'A list of at most 60 card codes.');
          ELSIF EXISTS (SELECT 1 FROM jsonb_array_elements(tb -> 'half') e WHERE jsonb_typeof(e) <> 'string' OR NOT ((e #>> '{}') = ANY (cards))) THEN
            errs := errs || public.reg_err_item('/tabs/' || tab || '/half', 'unknown_card', 'Not a card of the dashboard.');
          ELSIF (SELECT count(DISTINCT e) FROM jsonb_array_elements(tb -> 'half') e) <> jsonb_array_length(tb -> 'half') THEN
            errs := errs || public.reg_err_item('/tabs/' || tab || '/half', 'duplicate', 'This card is listed twice.');
          END IF;
        END IF;
        IF tb ? 'sections' THEN
          IF jsonb_typeof(tb -> 'sections') IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(tb -> 'sections')) > 20 THEN
            errs := errs || public.reg_err_item('/tabs/' || tab || '/sections', 'invalid', 'An object of at most 20 headings.');
          ELSIF EXISTS (SELECT 1 FROM jsonb_each(tb -> 'sections') kv WHERE NOT (kv.key = ANY (cards)) OR jsonb_typeof(kv.value) <> 'string'
                          OR char_length(kv.value #>> '{}') NOT BETWEEN 1 AND 60) THEN
            errs := errs || public.reg_err_item('/tabs/' || tab || '/sections', 'invalid', 'A heading of a card of the dashboard, 1 to 60 characters.');
          END IF;
        END IF;
      END IF;
    END LOOP;
  END IF;

$blk$;
  new_def := replace(def, anchor, blk || anchor);
  EXECUTE new_def;
END $$;
