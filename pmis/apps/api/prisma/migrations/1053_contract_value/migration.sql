-- 1053_contract_value (contract 0.15.1058): the contract record of the Contractors register gets a typed value (amount + currency).
-- Mirror: apps/api/prisma/migrations/1053_contract_value/migration.sql (kept byte-identical).
--
-- Additive:
--   1. The currency list Currency (list catalogue, editable in Settings, Lists: add, edit, disable) with LYD, USD, EUR.
--   2. Two fields of the Contractors register for the record type contract: contract_value (number) and contract_currency (list Currency).
--   3. external_party_contracts gets amount and currency (nullable); the approval trigger copies them; the validation accepts the two keys.
-- The two functions are patched by their stored text (as 0302 does), never replaced whole. Idempotent. No grant, permission or threshold changes.

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('Currency', 'Currency', 'العملة', false, 'pending', false, 'Currencies of contract values and costs (budget topic). Add, edit or disable values in Settings, Lists.')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('Currency', 'LYD', 'LYD', 'دينار ليبي', 10), ('Currency', 'USD', 'USD', 'دولار أمريكي', 20), ('Currency', 'EUR', 'EUR', 'يورو', 30)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('contractors', 'contract_value',    'Contract Value', 'قيمة العقد',  'number',    false, false, false, NULL, false, 'Contract', 48, NULL),
  ('contractors', 'contract_currency', 'Contract Currency', 'عملة العقد', 'list_code', false, false, false, NULL, false, 'Contract', 49, 'Currency')
ON CONFLICT (register_key, code) DO NOTHING;

ALTER TABLE external_party_contracts ADD COLUMN IF NOT EXISTS amount numeric(18, 2) CHECK (amount IS NULL OR amount >= 0);
ALTER TABLE external_party_contracts ADD COLUMN IF NOT EXISTS currency text;
COMMENT ON COLUMN external_party_contracts.amount IS 'The contract value (1053), typed: copied from the contract_value of the approved Contractors record. NULL = not entered.';

DO $$
DECLARE def text; old_keys text := '''contract_scopes'', ''contract_status'']'; new_keys text := '''contract_scopes'', ''contract_status'', ''contract_value'', ''contract_currency'']';
BEGIN
  -- the validation accepts the two new keys
  def := pg_get_functiondef('public.reg_validate_contractors_p4b(uuid)'::regprocedure);
  IF position('''contract_value''' IN def) = 0 THEN
    IF position(old_keys IN def) = 0 THEN RAISE EXCEPTION 'reg_validate_contractors_p4b: the contract key list was not found'; END IF;
    def := replace(def, old_keys, new_keys);
    EXECUTE def;
  END IF;
  -- the approval trigger copies the value of a contract record
  def := pg_get_functiondef('public.p4b_contractors_on_approved()'::regprocedure);
  IF position('amount' IN def) = 0 THEN
    IF position('(id, party_id, contract_ref, scopes, start_date, end_date, status, origin, source_record_id)
    VALUES (NEW.entity_id, NEW.external_party_id,' IN def) = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved: the contract insert was not found'; END IF;
    def := replace(def, '(id, party_id, contract_ref, scopes, start_date, end_date, status, origin, source_record_id)
    VALUES (NEW.entity_id, NEW.external_party_id,', '(id, party_id, contract_ref, scopes, start_date, end_date, status, origin, source_record_id, amount, currency)
    VALUES (NEW.entity_id, NEW.external_party_id,');
    def := replace(def, 'lower(coalesce(d ->> ''contract_status'', ''Active'')), ''contract'', NEW.id)', 'lower(coalesce(d ->> ''contract_status'', ''Active'')), ''contract'', NEW.id,
            CASE WHEN d ->> ''contract_value'' ~ ''^[0-9]+([.][0-9]+)?$'' THEN (d ->> ''contract_value'')::numeric END, nullif(d ->> ''contract_currency'', ''''))');
    def := replace(def, 'status = EXCLUDED.status, source_record_id = EXCLUDED.source_record_id, updated_at = now();
  END IF;
  RETURN NULL;', 'status = EXCLUDED.status, source_record_id = EXCLUDED.source_record_id, amount = EXCLUDED.amount, currency = EXCLUDED.currency, updated_at = now();
  END IF;
  RETURN NULL;');
    IF position('EXCLUDED.amount' IN def) = 0 OR position('contract_currency' IN def) = 0 THEN RAISE EXCEPTION 'p4b_contractors_on_approved: the contract statement was not patched'; END IF;
    EXECUTE def;
  END IF;
END $$;
