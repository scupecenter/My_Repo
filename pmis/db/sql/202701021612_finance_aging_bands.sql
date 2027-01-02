-- 202701021612_finance_aging_bands (S5): the aging bands of the open invoices on the Finance hub are a list of 2 to 6 ascending day bounds, not two fixed
-- bounds. Same guarded ui.features setting (section finance_hub, key aging_days), same reason, If-Match and audit. Only ui_features_validate() is
-- patched in place (idempotent). The seed [30, 60] stays, so nothing changes until a list is saved. No table, no permission change.
-- Mirror: db/sql/202701021612_finance_aging_bands.sql (byte-identical).
DO $$
DECLARE src text;
BEGIN
  src := pg_get_functiondef('public.ui_features_validate(jsonb)'::regprocedure);
  IF position('finance_hub' IN src) = 0 THEN RAISE EXCEPTION 'ui_features_validate() has no finance_hub block to patch'; END IF;
  IF position('aging_bands_1020' IN src) = 0 THEN
    IF position('jsonb_array_length(v) <> 2' IN src) = 0 OR position('(v ->> 0)::integer >= (v ->> 1)::integer' IN src) = 0 THEN
      RAISE EXCEPTION 'ui_features_validate() aging_days block not found';
    END IF;
    src := replace(src, 'jsonb_array_length(v) <> 2', 'jsonb_array_length(v) NOT BETWEEN 2 AND 6 /* aging_bands_1020 */');
    src := replace(src, 'Two day bounds, like [30, 60].', 'From 2 to 6 day bounds, like [30, 60].');
    src := replace(src, '(v ->> 0)::integer >= (v ->> 1)::integer', 'EXISTS (SELECT 1 FROM generate_series(1, jsonb_array_length(v) - 1) gi WHERE (v ->> (gi - 1))::integer >= (v ->> gi)::integer)');
    src := replace(src, 'The first bound must be smaller than the second.', 'Each bound must be larger than the one before it.');
    EXECUTE src;
  END IF;
END $$;
