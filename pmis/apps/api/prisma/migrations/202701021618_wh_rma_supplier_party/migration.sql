-- 202701021618_wh_rma_supplier_party: an optional link from a supplier return (RMA) to a supplier party (WH-11). Additive, optional, nothing changes for rows without it.
-- Mirror: db/sql/202701021618_wh_rma_supplier_party.sql (same number, byte-identical).
--
--   * wh_rma.supplier_party_id: optional reference to external_parties (type supplier). The supplier text stays the field people read and is filled from the
--     party name when the form leaves it empty. A party that is later deleted leaves the text in place (ON DELETE SET NULL).
--   * wh_rma_create takes one more optional trailing argument, p_supplier_party. The existing 6-argument function is renamed to wh_rma_create_base (its
--     EXECUTE for the app role is revoked) and the new 7-argument wh_rma_create, with the same name and the same app-role EXECUTE, validates the party and
--     calls it. The API gets no new door; the grant moves from the old signature to the new one.
--   * The prefill (latest "returned to supplier" exit of an item, and its last supplier) is read by the API from wh_movements, wh_movement_lines and wh_rma
--     under the caller's own row level security: no function, no grant.

ALTER TABLE wh_rma ADD COLUMN IF NOT EXISTS supplier_party_id UUID REFERENCES external_parties (id) ON DELETE SET NULL ON UPDATE CASCADE;
COMMENT ON COLUMN wh_rma.supplier_party_id IS '1517: optional supplier party of the return. The supplier text is filled from the party name when left empty. Written only by wh_rma_create (definer).';
CREATE INDEX IF NOT EXISTS wh_rma_supplier_party_idx ON wh_rma (supplier_party_id) WHERE supplier_party_id IS NOT NULL;

DO $$
BEGIN
  IF to_regprocedure('public.wh_rma_create(uuid,numeric,text,text,uuid,date,uuid)') IS NULL THEN
    ALTER FUNCTION wh_rma_create(uuid, numeric, text, text, uuid, date) RENAME TO wh_rma_create_base;
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
      EXECUTE 'REVOKE ALL ON FUNCTION wh_rma_create_base(uuid,numeric,text,text,uuid,date) FROM sham_app';
    END IF;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION wh_rma_create(p_item uuid, p_qty numeric, p_supplier text, p_reason text, p_movement uuid DEFAULT NULL, p_sent_on date DEFAULT NULL,
                                         p_supplier_party uuid DEFAULT NULL) RETURNS jsonb
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE pname text; sup text := p_supplier; res jsonb;
BEGIN
  IF p_supplier_party IS NOT NULL THEN
    PERFORM public.reg_require_grant('warehouse', NULL, 'create');
    SELECT e.name INTO pname FROM public.external_parties e WHERE e.id = p_supplier_party AND e.type = 'supplier' AND e.is_active;
    IF pname IS NULL THEN
      PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', jsonb_build_array(public.reg_err_item('/supplier_party_id', 'unknown_supplier', 'Not an active supplier party.'))));
    END IF;
    IF char_length(btrim(coalesce(sup, ''))) = 0 THEN sup := left(pname, 200); END IF;
  END IF;
  res := public.wh_rma_create_base(p_item, p_qty, sup, p_reason, p_movement, p_sent_on);
  IF p_supplier_party IS NOT NULL THEN
    UPDATE public.wh_rma SET supplier_party_id = p_supplier_party WHERE id = (res ->> 'id')::uuid;
    res := res || jsonb_build_object('supplier_party_id', p_supplier_party);
  END IF;
  RETURN res;
END $$;

ALTER FUNCTION wh_rma_create(uuid, numeric, text, text, uuid, date, uuid) OWNER TO sham_definer;
REVOKE ALL ON FUNCTION wh_rma_create(uuid, numeric, text, text, uuid, date, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION wh_rma_create(uuid, numeric, text, text, uuid, date, uuid) TO sham_definer;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'sham_app') THEN
    EXECUTE 'GRANT EXECUTE ON FUNCTION wh_rma_create(uuid,numeric,text,text,uuid,date,uuid) TO sham_app';
  END IF;
END $$;
