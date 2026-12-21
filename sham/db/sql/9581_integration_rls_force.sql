-- 9581 ERP linkage patch: FORCE ROW LEVEL SECURITY on the twelve integration tables of 9569-9579.
-- ENABLE alone lets the table owner bypass RLS; FORCE closes that. No policy on any of these tables:
-- only pmis_definer (BYPASSRLS) reaches them through the doors, exactly as before. Literal statements,
-- so a plain grep shows every table forced.
ALTER TABLE public.integration_links FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_identities FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_value_maps FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_conflicts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_record_refs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_field_provenance FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_outbox FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_deliveries FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_edi_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_attachments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.integration_subscriptions FORCE ROW LEVEL SECURITY;
