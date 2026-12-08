-- 8855_company_doc_expiry_weekly: FT-46, a weekly re-fire for the company_doc_expiry kind of 8035 (contract 0.15.8855). Notifications only, additive.
-- Mirror: db/sql/8855_company_doc_expiry_weekly.sql (kept identical to prisma/migrations/8855_company_doc_expiry_weekly/migration.sql).
-- Needs 8035 (the kind). Proposal of docs/plans/specs/pr-648-feat-alerts-company-document-expiry-kind.md.
--
--   company_doc_expiry gets one more optional param: repeat_weekly (boolean, default false).
--     false or absent: unchanged, one fire per document and expiry date (period exp:<expiry date>).
--     true: the first fire is the same (period exp:<expiry date>); while the document stays expired and not renewed, it fires again once for every
--           full 7 days past the expiry date, on the first daily run of that week (period exp:<expiry date>:w<n>, n = whole weeks past expiry, 1, 2, ...).
--           Before the expiry date nothing repeats. {{days}} stays the days left (negative once expired).
--
-- The params check and alert_rules_run() are accumulating objects, patched in place and idempotently as in 8035: no second engine, no new table,
-- no reset-plan change, no role grant added or widened.

-- 1. the params check
DO $$
DECLARE def text; old1 text; new1 text; anchor text; ins text; st int; rel int; cut int;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('repeat_weekly' IN def) = 0 THEN
    old1 := 'IF p_params - ''type_code'' - ''days'' <> ''{}''::jsonb THEN';
    st := position(old1 IN def);
    IF st = 0 OR position(old1 IN substr(def, st + 1)) > 0 THEN RAISE EXCEPTION 'alert_rule_params_errs: the company_doc_expiry anchor was not found once'; END IF;
    -- only the company_doc_expiry branch is touched: the days anchor is taken after its start (other kinds have the same days line)
    anchor := 'errs := errs || jsonb_build_object(''path'', ''/params/days'', ''code'', ''invalid'', ''message'', ''days is 0 to 365.'');';
    rel := position(anchor IN substr(def, st));
    IF rel = 0 THEN RAISE EXCEPTION 'alert_rule_params_errs: the days anchor was not found'; END IF;
    cut := st + rel - 1 + length(anchor);
    ins := E'\n    END IF;\n    IF p_params ? ''repeat_weekly'' AND jsonb_typeof(p_params -> ''repeat_weekly'') <> ''boolean'' THEN\n      errs := errs || jsonb_build_object(''path'', ''/params/repeat_weekly'', ''code'', ''invalid'', ''message'', ''repeat_weekly is true or false.'');';
    new1 := 'IF p_params - ''type_code'' - ''days'' - ''repeat_weekly'' <> ''{}''::jsonb THEN';
    def := substr(def, 1, st - 1) || new1 || substr(def, st + length(old1), cut - st - length(old1)) || ins || substr(def, cut);
    def := replace(def, 'This kind takes only type_code and days.', 'This kind takes only type_code, days and repeat_weekly.');
    EXECUTE def;
  END IF;
END $$;

-- 2. the daily evaluation
DO $$
DECLARE def text; old1 text; new1 text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('repeat_weekly' IN def) = 0 THEN
    old1 := '''exp:'' || c.exp::text, c.did::text, NULL,';
    IF position(old1 IN def) = 0 OR position(old1 IN substr(def, position(old1 IN def) + 1)) > 0 THEN RAISE EXCEPTION 'alert_rules_run: the company_doc_expiry fire anchor was not found once'; END IF;
    new1 := '''exp:'' || c.exp::text || CASE WHEN coalesce(r.params ->> ''repeat_weekly'', ''false'') = ''true'' AND d - c.exp >= 7 THEN '':w'' || ((d - c.exp) / 7)::text ELSE '''' END, c.did::text, NULL,';
    EXECUTE replace(def, old1, new1);
  END IF;
END $$;

GRANT SELECT ON public.company_documents, public.company_document_types, public.external_parties TO pmis_definer;
