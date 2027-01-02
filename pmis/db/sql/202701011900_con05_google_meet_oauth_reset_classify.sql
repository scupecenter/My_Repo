-- CON-05 follow-up: classify google_meet_oauth_states for data reset.
-- The table (202701011201) is the same single-use hashed state table as
-- zoom_oauth_states, which data_reset_plan keeps; expired or used rows
-- are deleted by google_meet_oauth_state_create, never by a reset.
-- Without a cat_reset_table row the reset dry run refuses with
-- "tables without a decision". Mirrored in docs/ops/data-reset.md.
-- Mirror: db/sql/202701011900_con05_google_meet_oauth_reset_classify.sql
-- (byte-identical).
DO $$
BEGIN
  IF to_regprocedure('public.cat_reset_table_upsert(text,text,text,text,integer,text,text)') IS NOT NULL THEN
    PERFORM public.cat_reset_table_upsert('google_meet_oauth_states', 'keep', NULL, NULL, 0, NULL,
      'CON-05 Google Meet OAuth state: single-use hashed state like zoom_oauth_states, kept by a reset');
  END IF;
END $$;
DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname='sham_reset_owner') THEN EXECUTE 'GRANT SELECT, UPDATE ON public.google_meet_oauth_states TO sham_reset_owner'; END IF; END $$;
