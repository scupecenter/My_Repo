-- 202701021309_report_company_prepare_sender (follow-up of 8404 and 8405, audit finding; Ahmed's standing rule 2026-12-08): report_company_prepare names the contacts of any
-- company (name, email, company) to any signed-in caller once the switch is on. 8405 gated the delivery doors with report_company_require_sender() (the view and edit
-- rights of Contractors) but not this one. It now checks the sender right right after the switch, so the contact list is the sender's only. The body is otherwise
-- unchanged, same signature, owner and grants (not touched). report_company_delivery_send calls it, so it needs the right as before. Tighten only.
-- Mirror: apps/api/prisma/migrations/202701021309_report_company_prepare_sender/migration.sql (kept byte-identical).

CREATE OR REPLACE FUNCTION report_company_prepare(p_contacts uuid[]) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE r uuid[]; out jsonb;
BEGIN
  IF public.app_actor() IS NULL THEN RAISE EXCEPTION 'no signed-in actor' USING ERRCODE = 'insufficient_privilege'; END IF;
  PERFORM public.report_company_require_on();
  PERFORM public.report_company_require_sender();
  SELECT coalesce(array_agg(DISTINCT x), '{}') INTO r FROM unnest(coalesce(p_contacts, '{}')) x;
  IF cardinality(r) < 1 OR cardinality(r) > 20 THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Pick 1 to 20 contacts.')));
  END IF;
  SELECT coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'email', c.email, 'company_id', p.id, 'company', p.name) ORDER BY p.name, c.name), '[]'::jsonb) INTO out
  FROM public.company_contacts c JOIN public.external_parties p ON p.id = c.party_id AND p.is_active
  WHERE c.id = ANY (r) AND c.is_active AND c.email IS NOT NULL;
  IF jsonb_array_length(out) <> cardinality(r) THEN
    PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', public.reg_err_item('/contact_ids', 'invalid', 'Contacts must be active, with an email address, of an active company.')));
  END IF;
  RETURN out;
END $$;
