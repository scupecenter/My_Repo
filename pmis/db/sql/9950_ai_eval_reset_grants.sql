-- 9950_ai_eval_reset_grants: the reset role may clear the AI evaluation tables.
-- Mirror: db/sql/9950_ai_eval_reset_grants.sql (kept byte-identical).
SELECT set_config('app.region_ids', '*', true);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['ai_eval_reviews','ai_eval_runs','ai_feedback'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_reset_owner') THEN
      EXECUTE format('GRANT SELECT, DELETE ON public.%I TO pmis_reset_owner', t);
    END IF;
  END LOOP;
END $$;
