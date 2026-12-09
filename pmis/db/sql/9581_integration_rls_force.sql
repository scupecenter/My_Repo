-- 9581 ERP linkage patch: FORCE ROW LEVEL SECURITY on the twelve integration tables of 9569-9579.
-- ENABLE alone lets the table owner bypass RLS; FORCE closes that. No policy on any of these tables:
-- only pmis_definer (BYPASSRLS) reaches them through the doors, exactly as before.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'integration_links', 'integration_identities', 'integration_value_maps', 'integration_conflicts',
    'integration_runs', 'integration_record_refs', 'integration_field_provenance', 'integration_outbox',
    'integration_deliveries', 'integration_edi_templates', 'integration_attachments', 'integration_subscriptions'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
END $$;
