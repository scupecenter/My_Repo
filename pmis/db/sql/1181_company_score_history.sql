

-- Data reset coverage (0152): the frozen monthly scores are kept with the companies they describe (KEEP, as the manual adjustments of 878). data_reset_plan() is patched in place (0361 pattern), never redefined.
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.data_reset_plan()'::regprocedure);
  IF position('''company_score_history''' IN def) = 0 THEN
    IF position('''company_score_config''' IN def) = 0 THEN RAISE EXCEPTION 'data_reset_plan: the anchor company_score_config was not found'; END IF;
    def := replace(def, '''company_score_config''', '''company_score_config'', ''company_score_history''');
    EXECUTE def;
  END IF;
END $$;
GRANT SELECT, UPDATE ON public.company_score_history TO pmis_reset_owner;
