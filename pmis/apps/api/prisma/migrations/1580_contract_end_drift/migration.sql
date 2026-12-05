-- 1580_contract_end_drift: item 12 drift check. The end date of a company's contract is stored twice: external_parties.contract_end (written by the Contractors company record, 024)
-- and external_party_contracts.end_date of the origin 'company' row (written by the same approval, 060). contract_end_drift() lists the parties where the two differ, so a test (and the ops review)
-- can see a drift. Read only, no table, no trigger, no setting; owned by pmis_definer, no grant to pmis_app.
-- Mirror: apps/api/prisma/migrations/1580_contract_end_drift/migration.sql (byte-identical).
CREATE OR REPLACE FUNCTION contract_end_drift() RETURNS TABLE (party_id uuid, party_contract_end date, contract_id uuid, contract_end date)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT p.id, p.contract_end, c.id, c.end_date
  FROM public.external_parties p
  JOIN public.external_party_contracts c ON c.party_id = p.id AND c.origin = 'company'
  WHERE p.contract_end IS DISTINCT FROM c.end_date
  ORDER BY p.id
$$;
DO $$
BEGIN
  ALTER FUNCTION contract_end_drift() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION contract_end_drift() FROM PUBLIC;
  GRANT EXECUTE ON FUNCTION contract_end_drift() TO pmis_definer;
END $$;
