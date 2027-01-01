-- CORE-06 follow-up: classify activation_manual_keys for data reset.
-- The table is configuration/state (manual activation keys), kept by a
-- reset like activation_packs; without a cat_reset_table row the reset
-- dry run refuses with "tables without a decision". Mirrored in
-- docs/ops/data-reset.md.
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('activation_manual_keys', 'keep', NULL, NULL, 0, NULL,
      'CORE-06 manual activation keys: configuration/state, kept by a reset');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.activation_manual_keys TO sham_reset_owner'; END IF; END $$;
