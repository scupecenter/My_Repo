-- 3670_r3a_register_completeness: R-3 review, group A (registers on main). Additive; no table, no grant, no permission change; nothing is deleted.
-- Mirror: db/sql/3670_r3a_register_completeness.sql (kept identical to prisma/migrations/3670_r3a_register_completeness/migration.sql).
--
-- What the owner asked for (R-3 findings 1a, 3a, 8a, 14a, 14b, 21a): the fields a register needs by international practice, every reference a declared link
-- (no free-text id), each switch editable in Settings, nothing changes until an admin turns it on.
--   1. procurement.supplier_party_id: the supplier company of an order (a company of the Contractors list). An invoice that names the order and no supplier
--      reads the supplier from the order (a typed supplier always wins). Rule procurement.supplier_required (Settings > Register rules, default off).
--   2. gecol.account_no: the GECOL billing account number.
--   3. contractors.insurance_expiry: the company insurance expiry, with an expiry radar entry (enabled = false, the 0360/1450 setting).
--   4. incidents.contractor_record_id: the responsible contractor (declared link to contractors, company), reportable (yes/no) and authority_notified_date.
--      A notification date needs reportable = yes and cannot precede the incident. Rule incidents.reportable_required (default off).
--   5. change_control.cost_impact and time_impact_days (both optional numbers). Rule change_control.impact_required (default off).
-- Every statement is idempotent. The checks run only while a record is in entry, like the invoice rules (0407), and never during seeding.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('procurement',    'supplier_party_id',      'Supplier company (Contractors list)', 'شركة المورّد (قائمة المقاولين)', 'text',   false, false, false, NULL, false, 'Assignment',          75),
  ('gecol',          'account_no',             'GECOL account No.',                   'رقم حساب الشركة العامة للكهرباء', 'text',  false, false, false, NULL, false, 'Meter and power-on',  125),
  ('contractors',    'insurance_expiry',       'Insurance expiry',                    'انتهاء التأمين',                  'date',  false, false, false, NULL, false, 'Contract',            55),
  ('incidents',      'contractor_record_id',   'Responsible contractor (optional)',   'المقاول المسؤول (اختياري)',       'text',  false, false, false, NULL, false, 'Authority and contractor', 110),
  ('incidents',      'reportable',             'Reportable to the authority',         'يجب إبلاغ الجهة الرسمية',         'yes_no', false, false, false, NULL, true,  'Authority and contractor', 120),
  ('incidents',      'authority_notified_date','Authority notified on',               'تاريخ إبلاغ الجهة الرسمية',       'date',  false, true,  false, NULL, false, 'Authority and contractor', 130),
  ('change_control', 'cost_impact',            'Cost impact (LYD, optional)',         'الأثر على التكلفة (د.ل، اختياري)', 'number', false, false, false, NULL, false, 'Impact',             110),
  ('change_control', 'time_impact_days',       'Time impact (days, optional)',        'الأثر على الجدول (أيام، اختياري)', 'number', false, false, false, NULL, false, 'Impact',             120)
ON CONFLICT (register_key, code) DO NOTHING;

-- Declared link: the responsible contractor of an incident (picker, Related records panel on both sides, orphan report, filters). enforce = false until the
-- orphan check passes (Settings > Register links).
INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('incidents', 'contractor_record_id', 'contractors', 'company'::text, false, ARRAY['contractor_name', 'contract_ref']::text[], false, 3670)
) v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- The rules of the three registers (all default off: nothing changes on deploy).
UPDATE register_definitions SET rules = '{"supplier_required": false}'::jsonb || coalesce(rules, '{}'::jsonb) WHERE register_key = 'procurement';
UPDATE register_definitions SET rules = '{"reportable_required": false}'::jsonb || coalesce(rules, '{}'::jsonb) WHERE register_key = 'incidents';
UPDATE register_definitions SET rules = '{"impact_required": false}'::jsonb || coalesce(rules, '{}'::jsonb) WHERE register_key = 'change_control';

-- Settings > Register rules lists them (the list function is patched in place, asserted, idempotent).
DO $$
DECLARE def text; head text := 'SELECT jsonb_build_array(';
BEGIN
  def := pg_get_functiondef('public.register_rule_catalogue()'::regprocedure);
  IF position('reportable_required' IN def) = 0 THEN
    IF (length(def) - length(replace(def, head, ''))) / length(head) <> 1 THEN RAISE EXCEPTION 'register_rule_catalogue: the list start is not there exactly once'; END IF;
    def := replace(def, head, head || E'\n'
      || E'    jsonb_build_object(''register_key'', ''procurement'', ''key'', ''supplier_required'', ''type'', ''boolean'', ''default'', false,\n'
      || E'      ''label_en'', ''An order must name its supplier company'', ''label_ar'', ''أمر المشتريات يجب أن يحدد شركة المورّد''),\n'
      || E'    jsonb_build_object(''register_key'', ''incidents'', ''key'', ''reportable_required'', ''type'', ''boolean'', ''default'', false,\n'
      || E'      ''label_en'', ''An incident must say whether it is reportable to the authority'', ''label_ar'', ''الحادث يجب أن يحدد هل يلزم إبلاغ الجهة الرسمية''),\n'
      || E'    jsonb_build_object(''register_key'', ''change_control'', ''key'', ''impact_required'', ''type'', ''boolean'', ''default'', false,\n'
      || E'      ''label_en'', ''A change must state its cost and time impact'', ''label_ar'', ''التغيير يجب أن يحدد أثره على التكلفة والجدول''),');
    EXECUTE def;
  END IF;
END $$;

-- The checks, one trigger for the three registers (entry state only, never while seeding).
CREATE OR REPLACE FUNCTION r3a_register_rules() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  d jsonb := NEW.data; errs jsonb := '[]'::jsonb; rl jsonb; pn text; inc date;
  uuid_re text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; date_re text := '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
BEGIN
  IF public.app_is_seeding() THEN RETURN NEW; END IF;
  IF NOT (NEW.state = 'entry' OR (TG_OP = 'UPDATE' AND OLD.state = 'entry' AND NEW.state <> 'voided')) THEN RETURN NEW; END IF;
  SELECT x.rules INTO rl FROM public.register_definitions x WHERE x.register_key = NEW.register_key;
  rl := coalesce(rl, '{}'::jsonb);
  IF NEW.register_key = 'procurement' THEN
    IF coalesce(d ->> 'supplier_party_id', '') = '' THEN
      NEW.data := NEW.data - 'supplier_party_id';
      IF coalesce((rl ->> 'supplier_required')::boolean, false) THEN
        errs := errs || public.reg_err_item('/data/supplier_party_id', 'supplier_required', 'Settings require an order to name its supplier company.');
      END IF;
    ELSIF NOT (TG_OP = 'UPDATE' AND OLD.data ->> 'supplier_party_id' IS NOT DISTINCT FROM d ->> 'supplier_party_id') THEN
      IF d ->> 'supplier_party_id' !~* uuid_re THEN
        errs := errs || public.reg_err_item('/data/supplier_party_id', 'invalid', 'A company id.');
      ELSE
        SELECT x.name INTO pn FROM public.external_parties x WHERE x.id = (d ->> 'supplier_party_id')::uuid AND x.is_active;
        IF NOT FOUND THEN errs := errs || public.reg_err_item('/data/supplier_party_id', 'unknown_company', 'Not an active company of the Contractors list.'); END IF;
      END IF;
    END IF;
  ELSIF NEW.register_key = 'incidents' THEN
    IF coalesce(d ->> 'authority_notified_date', '') <> '' THEN
      IF d ->> 'authority_notified_date' !~ date_re THEN
        errs := errs || public.reg_err_item('/data/authority_notified_date', 'invalid', 'A date.');
      ELSIF coalesce(d ->> 'reportable', '') <> 'true' THEN
        errs := errs || public.reg_err_item('/data/authority_notified_date', 'not_reportable', 'A notification date needs the incident to be marked reportable.');
      ELSIF coalesce(d ->> 'incident_date', '') ~ date_re AND (d ->> 'authority_notified_date')::date < (d ->> 'incident_date')::date THEN
        errs := errs || public.reg_err_item('/data/authority_notified_date', 'before_incident', 'The authority cannot be notified before the incident date.');
      END IF;
    END IF;
    IF coalesce((rl ->> 'reportable_required')::boolean, false) AND coalesce(d ->> 'reportable', '') = '' THEN
      errs := errs || public.reg_err_item('/data/reportable', 'reportable_required', 'Settings require an incident to say whether it is reportable to the authority.');
    END IF;
  ELSIF NEW.register_key = 'change_control' THEN
    IF coalesce((rl ->> 'impact_required')::boolean, false) THEN
      IF coalesce(d ->> 'cost_impact', '') = '' THEN errs := errs || public.reg_err_item('/data/cost_impact', 'impact_required', 'Settings require a change to state its cost impact (0 when none).'); END IF;
      IF coalesce(d ->> 'time_impact_days', '') = '' THEN errs := errs || public.reg_err_item('/data/time_impact_days', 'impact_required', 'Settings require a change to state its time impact in days (0 when none).'); END IF;
    END IF;
    IF coalesce(d ->> 'time_impact_days', '') ~ '^-?[0-9]+(\.[0-9]+)?$' AND (d ->> 'time_impact_days')::numeric <> trunc((d ->> 'time_impact_days')::numeric) THEN
      errs := errs || public.reg_err_item('/data/time_impact_days', 'whole_days', 'The time impact is a whole number of days.');
    END IF;
  END IF;
  IF jsonb_array_length(errs) > 0 THEN PERFORM public.wf_err('validation_failed', jsonb_build_object('errors', errs)); END IF;
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS b_r3a_rules ON register_records;
CREATE TRIGGER b_r3a_rules BEFORE INSERT OR UPDATE OF data, state ON register_records
  FOR EACH ROW WHEN (NEW.register_key IN ('procurement', 'incidents', 'change_control')) EXECUTE FUNCTION r3a_register_rules();

-- An invoice that names its order and no supplier reads the supplier from the order (a typed supplier always wins; an inactive company is not copied).
DO $$
DECLARE def text; n text := E'    IF coalesce(NEW.data ->> ''supplier_party_id'', '''') = '''' AND coalesce((inv_rules ->> ''supplier_required'')::boolean, false) THEN';
        blk text;
BEGIN
  def := pg_get_functiondef('public.invoice_links_rules()'::regprocedure);
  IF position('r3a_order_supplier' IN def) = 0 THEN
    IF (length(def) - length(replace(def, n, ''))) / length(n) <> 1 THEN RAISE EXCEPTION 'invoice_links_rules: the supplier rule line is not there exactly once'; END IF;
    blk := E'    -- r3a_order_supplier: the supplier of the order fills an empty supplier (R-3 1a)\n'
      || E'    IF coalesce(NEW.data ->> ''supplier_party_id'', '''') = '''' AND inv_ord.entity_id IS NOT NULL AND coalesce(inv_ord.data ->> ''supplier_party_id'', '''') ~* uuid_re THEN\n'
      || E'      SELECT x.name INTO pn FROM public.external_parties x WHERE x.id = (inv_ord.data ->> ''supplier_party_id'')::uuid AND x.is_active;\n'
      || E'      IF FOUND THEN\n'
      || E'        NEW.data := NEW.data || jsonb_build_object(''supplier_party_id'', inv_ord.data ->> ''supplier_party_id'');\n'
      || E'        IF coalesce(NEW.data ->> ''supplier'', '''') = '''' THEN NEW.data := NEW.data || jsonb_build_object(''supplier'', pn); END IF;\n'
      || E'      END IF;\n'
      || E'    END IF;\n';
    EXECUTE replace(def, n, blk || n);
  END IF;
END $$;

-- The insurance expiry joins the expiry radar (setting expiry.radar, enabled = false: an admin turns it on), same entry shape as 1450.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = 'contractors' AND f.code = 'insurance_expiry' AND f.is_active AND f.field_type = 'date')
     AND EXISTS (SELECT 1 FROM public.settings WHERE key = 'expiry.radar')
     AND NOT EXISTS (SELECT 1 FROM public.settings st, jsonb_each(st.value -> 'registers') en WHERE st.key = 'expiry.radar' AND split_part(en.key, '#', 1) = 'contractors' AND en.value ->> 'field' = 'insurance_expiry') THEN
    UPDATE public.settings SET value = jsonb_set(value, ARRAY['registers', CASE WHEN value -> 'registers' ? 'contractors' THEN 'contractors#insurance_expiry' ELSE 'contractors' END],
             jsonb_build_object('field', 'insurance_expiry', 'lead_days', jsonb_build_array(30, 14, 7), 'enabled', false, 'recipients', 'matrix', 'repeat_days', 0, 'overdue_days', 0), true)
     WHERE key = 'expiry.radar';
  END IF;
END $$;

DO $$
BEGIN
  ALTER FUNCTION r3a_register_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION r3a_register_rules() FROM PUBLIC;
  ALTER FUNCTION invoice_links_rules() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION invoice_links_rules() FROM PUBLIC;
  ALTER FUNCTION register_rule_catalogue() OWNER TO pmis_definer;
  REVOKE ALL ON FUNCTION register_rule_catalogue() FROM PUBLIC;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pmis_app') THEN
    GRANT EXECUTE ON FUNCTION register_rule_catalogue() TO pmis_app;
  END IF;
END $$;

SELECT tpl_sync_all();
