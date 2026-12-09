-- 9527_k2b_company_status_order_value: Companies K2b + automation 2 + the order value field (batch 5, contract 0.15.9527). Additive: no new table, no grant, no role or permission change.
-- Mirror: db/sql/9527_k2b_company_status_order_value.sql (kept identical to prisma/migrations/9527_k2b_company_status_order_value/migration.sql).
--
--   (1) Six additive columns of the Contractors register (record type company): the reason, date and approver of a suspension and of a
--       blacklisting (K2b). Plain optional fields of the Contract section, right after Status (sort 60). The record form, the list and
--       the versions render them from the catalogue like every other field.
--   (2) Procurement gains the Order Value field (K2b, "order value field" of the batch gap list): a plain data field of the record,
--       shown in the list. It is not written through to the typed table; the register record is its place.
--   (3) The Contractor column warns about a duplicate name (K2b duplicate check) through the warn-only mechanism of 8005
--       (register_fields.warn_duplicates): the duplicate check names the other company, nothing is refused.
--   The catalogue validator (0024, wrapped by 0060) is wrapped once more so the six fields are accepted on a company record.
--   (4) automation 2: register_save_warnings (1626) also answers the kind company_inactive for a Procurement draft whose company is
--       currently Suspended or Blacklisted. The block stays as it is (a suspended or blacklisted company deactivates its party,
--       0025/Q294) and is not rebuilt; this warning shows while the order is still typed. The function is patched in place
--       (pg_get_functiondef, anchored, idempotent; it fails loudly when an anchor is missing), so a later patch of another kind still applies.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('contractors', 'suspend_reason',   'Suspension Reason', 'سبب الإيقاف',   'text',   false, false, false, NULL, false, 'Contract', 61),
  ('contractors', 'suspend_date',     'Suspension Date',   'تاريخ الإيقاف', 'date',   false, false, false, NULL, false, 'Contract', 62),
  ('contractors', 'suspend_by',       'Suspended By',      'أوقف بواسطة',   'user',   false, false, false, NULL, false, 'Contract', 63),
  ('contractors', 'blacklist_reason', 'Blacklist Reason',  'سبب الحظر',     'text',   false, false, false, NULL, false, 'Contract', 64),
  ('contractors', 'blacklist_date',   'Blacklist Date',    'تاريخ الحظر',   'date',   false, false, false, NULL, false, 'Contract', 65),
  ('contractors', 'blacklist_by',     'Blacklisted By',    'حظر بواسطة',    'user',   false, false, false, NULL, false, 'Contract', 66),
  ('procurement', 'order_value',      'Order Value',       'قيمة الطلب',    'number', false, false, false, NULL, true,  'Order',    65)
ON CONFLICT (register_key, code) DO NOTHING;

UPDATE register_fields SET warn_duplicates = true WHERE register_key = 'contractors' AND code = 'contractor_name' AND field_type = 'text' AND warn_duplicates IS DISTINCT FROM true;

-- The six K2b fields belong to a company record: the catalogue validator (0024, wrapped by 0060) is wrapped once more, same pattern as
-- 0060, and the not_applicable errors of the new fields are dropped for a company record. reg_validate calls reg_validate_catalog by name.
ALTER FUNCTION reg_validate_catalog(uuid) RENAME TO reg_validate_catalog_base2;

CREATE OR REPLACE FUNCTION reg_validate_catalog(p_record uuid) RETURNS jsonb
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE r public.register_records%ROWTYPE; errs jsonb;
BEGIN
  SELECT * INTO r FROM public.register_records WHERE id = p_record;
  errs := public.reg_validate_catalog_base2(p_record);
  IF r.register_key = 'contractors' AND r.record_type = 'company' THEN
    SELECT coalesce(jsonb_agg(e), '[]'::jsonb) INTO errs FROM jsonb_array_elements(errs) e
    WHERE NOT (e ->> 'code' = 'not_applicable' AND e ->> 'path' IN ('/data/suspend_reason', '/data/suspend_date', '/data/suspend_by', '/data/blacklist_reason', '/data/blacklist_date', '/data/blacklist_by'));
  END IF;
  RETURN errs;
END $$;

ALTER FUNCTION reg_validate_catalog(uuid) OWNER TO pmis_definer;
REVOKE ALL ON FUNCTION reg_validate_catalog(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION reg_validate_catalog(uuid) TO pmis_definer;

-- automation 2: company_inactive in register_save_warnings (in-place patch, anchored, idempotent, loud on a missing anchor)
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.register_save_warnings(text,uuid,jsonb)'::regprocedure);
  IF position('company_inactive' IN def) > 0 THEN RETURN; END IF;
  IF position('out jsonb := ''[]''::jsonb; team uuid;' IN def) = 0 THEN RAISE EXCEPTION 'register_save_warnings(): the DECLARE anchor is missing'; END IF;
  IF position('IF party IS NOT NULL AND scope IS NOT NULL THEN' IN def) = 0 THEN RAISE EXCEPTION 'register_save_warnings(): the contract-check anchor is missing'; END IF;
  def := replace(def, 'out jsonb := ''[]''::jsonb; team uuid;', 'out jsonb := ''[]''::jsonb; cstatus text; team uuid;');
  def := replace(def, 'IF party IS NOT NULL AND scope IS NOT NULL THEN',
$patch$IF party IS NOT NULL THEN
      SELECT rr.data ->> 'company_status' INTO cstatus
        FROM public.register_records rr
       WHERE rr.register_key = 'contractors' AND rr.record_type = 'company' AND rr.entity_id = party AND rr.is_current AND rr.state = 'approved'
       ORDER BY rr.version_no DESC LIMIT 1;
      IF lower(coalesce(cstatus, '')) IN ('suspended', 'blacklisted') THEN
        out := out || jsonb_build_array(jsonb_build_object('kind', 'company_inactive', 'status', cstatus,
          'message', 'This company is ' || cstatus || '; a review is needed before new work with it.'));
      END IF;
    END IF;
    IF party IS NOT NULL AND scope IS NOT NULL THEN$patch$);
  EXECUTE def;
END $$;
