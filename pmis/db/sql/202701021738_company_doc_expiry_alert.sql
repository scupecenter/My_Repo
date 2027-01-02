-- 202701021738_company_doc_expiry_alert: the company document expiry rule of the Automation centre (automation item 1; contract 0.15.826). Notifications only, additive.
-- Mirror: db/sql/202701021738_company_doc_expiry_alert.sql (kept identical to prisma/migrations/202701021738_company_doc_expiry_alert/migration.sql).
-- Needs 0745 (company_documents, company_document_types): it is built on the companies documents branch.
--
--   company_doc_expiry  {type_code?, days 0..365 optional}  fires once per document and expiry date for every active document of an active company whose
--                 expiry date is inside the lead window or already past. The window is `days` when given, else the lead days of the document type
--                 (Settings > Companies > document types). type_code narrows the rule to one document type. A document that was renewed (the same
--                 company and type holds an active document with a later expiry date) is skipped. period: exp:<expiry date>, target: the document id.
--                 Placeholders: {{company}}, {{type}} (the document type label), {{date}} (the expiry date), {{days}} (days left, negative once expired).
--                 Audience, templates, link (default /companies/<id>), the journal (alert_rule_fires) are those of 0342. Information only: nothing is blocked.
--                 It is a second, configurable channel next to company_documents_daily_alerts() (0745), which stays as it is (its own audience and text).
--
-- The kind list of the table, alert_rule_params_errs() and alert_rules_run() are accumulating objects, patched in place and idempotently as in 0650.
-- No table, no reset-plan change, no role grant widened.

-- 1. the closed kind list of the table
DO $$
DECLARE cname text; def text;
BEGIN
  SELECT c.conname, pg_get_constraintdef(c.oid) INTO cname, def FROM pg_constraint c
   WHERE c.conrelid = 'public.alert_rules'::regclass AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%record_idle%' LIMIT 1;
  IF cname IS NULL THEN RAISE EXCEPTION 'alert_rules: the kind check was not found'; END IF;
  IF position('company_doc_expiry' IN def) = 0 THEN
    IF position('''record_idle''' IN def) = 0 THEN RAISE EXCEPTION 'alert_rules: the kind list anchor was not found'; END IF;
    EXECUTE format('ALTER TABLE public.alert_rules DROP CONSTRAINT %I', cname);
    EXECUTE format('ALTER TABLE public.alert_rules ADD CONSTRAINT %I %s', cname, replace(def, '''record_idle''', '''record_idle'', ''company_doc_expiry'''));
  END IF;
END $$;

-- 2. the params check
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rule_params_errs(text,jsonb)'::regprocedure);
  IF position('company_doc_expiry' IN def) = 0 THEN
    ins := $ins$ELSIF p_kind = 'company_doc_expiry' THEN
    IF p_params - 'type_code' - 'days' <> '{}'::jsonb THEN
      errs := errs || jsonb_build_object('path', '/params', 'code', 'invalid', 'message', 'This kind takes only type_code and days.');
    END IF;
    IF p_params ? 'type_code' AND (jsonb_typeof(p_params -> 'type_code') <> 'string' OR NOT EXISTS (SELECT 1 FROM public.company_document_types k WHERE k.code = p_params ->> 'type_code')) THEN
      errs := errs || jsonb_build_object('path', '/params/type_code', 'code', 'invalid', 'message', 'type_code must be a company document type.');
    END IF;
    IF p_params ? 'days' AND (coalesce(p_params ->> 'days', '') !~ '^[0-9]+$' OR NOT ((p_params ->> 'days')::numeric BETWEEN 0 AND 365)) THEN
      errs := errs || jsonb_build_object('path', '/params/days', 'code', 'invalid', 'message', 'days is 0 to 365.');
    END IF;
  $ins$;
    IF regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rule_params_errs: the unknown-kind anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, 'ELSE(\s+errs := errs \|\| jsonb_build_object\(''path'', ''/kind'')', ins || 'ELSE\1');
  END IF;
END $$;

-- 3. the daily evaluation
DO $$
DECLARE def text; ins text;
BEGIN
  def := pg_get_functiondef('public.alert_rules_run(date)'::regprocedure);
  IF position('company_doc_expiry' IN def) = 0 THEN
    ins := $ins$ELSIF r.kind = 'company_doc_expiry' THEN
      FOR c IN SELECT cd.id AS did, cd.expires_on AS exp, ty.label_en AS tl, p.id AS pid, p.name AS pname, (cd.expires_on - d) AS left_days
               FROM public.company_documents cd
                 JOIN public.company_document_types ty ON ty.code = cd.type_code AND ty.is_active
                 JOIN public.external_parties p ON p.id = cd.party_id AND p.is_active
               WHERE cd.is_active AND cd.expires_on IS NOT NULL
                 AND cd.expires_on <= d + coalesce(nullif(r.params ->> 'days', '')::int, ty.lead_days)
                 AND (r.params ->> 'type_code' IS NULL OR cd.type_code = r.params ->> 'type_code')
                 AND NOT EXISTS (SELECT 1 FROM public.company_documents nx WHERE nx.party_id = cd.party_id AND nx.type_code = cd.type_code AND nx.is_active
                                 AND nx.id <> cd.id AND nx.expires_on > cd.expires_on)
               ORDER BY cd.expires_on, cd.id LOOP
        t_en := replace(replace(replace(replace(replace(r.title_en, '{{company}}', c.pname), '{{type}}', c.tl), '{{date}}', c.exp::text), '{{days}}', c.left_days::text), '{{region}}', '');
        t_ar := replace(replace(replace(replace(replace(r.title_ar, '{{company}}', c.pname), '{{type}}', c.tl), '{{date}}', c.exp::text), '{{days}}', c.left_days::text), '{{region}}', '');
        b_en := replace(replace(replace(replace(replace(r.body_en, '{{company}}', c.pname), '{{type}}', c.tl), '{{date}}', c.exp::text), '{{days}}', c.left_days::text), '{{region}}', '');
        b_ar := replace(replace(replace(replace(replace(r.body_ar, '{{company}}', c.pname), '{{type}}', c.tl), '{{date}}', c.exp::text), '{{days}}', c.left_days::text), '{{region}}', '');
        n := n + public.alert_rule_notify(r.id, 'exp:' || c.exp::text, c.did::text, NULL,
                  jsonb_build_object('en', t_en, 'ar', t_ar), jsonb_build_object('en', b_en, 'ar', b_ar),
                  coalesce(r.link, '/companies/' || c.pid::text), 'contractors');
      END LOOP;
    $ins$;
    IF regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', 'X\1') = def THEN
      RAISE EXCEPTION 'alert_rules_run: the loop end anchor was not found';
    END IF;
    EXECUTE regexp_replace(def, '(END IF;\s*END LOOP;\s*RETURN n;)', ins || '\1');
  END IF;
END $$;

GRANT SELECT ON public.company_documents, public.company_document_types, public.external_parties TO sham_definer;
