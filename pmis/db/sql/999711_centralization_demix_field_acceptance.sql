-- 999711_centralization_demix_field_acceptance: centralization items 66-68.
--   66 De-mix duplicated/mixed registers onto one source each, with no data loss:
--      a field may now declare the record types it belongs to
--      (register_fields.applies_to_types, empty = every type, legacy untyped
--      records keep working) and the single source that replaces a duplicated
--      field (register_fields.deprecated_by; the value stays stored and readable,
--      the form hides it). Contractors company/team/contract, permits_hse vs
--      permit_to_work, benefits_realization vs benefit_reviews, tools_equipment
--      asset/custody/calibration/generator, incidents safety/security owners,
--      corrective work order execution/cost/payment/performance sections,
--      hlc vs procurement_hlc, daily_plan vs site_daily_reports,
--      tenders/contract_boq/procurement and quality/acceptance_tests/warranty_dlp
--      each name their one source in rules.single_source / rules.section_owners.
--      The warehouse site_optional_types model is generalized: rules.site_link
--      'optional' lets benefits, benefit reviews, lessons, EHS certificates and
--      PPE issues be global (no forced site) or carry a site when they have one.
--   67 Field mode: field_registers keys stay [] by default; the API now validates
--      existence/enabled/offline capability server-side (settings-screens.service),
--      and rules.offline_allowed=false marks matrix-only/scope rows. A required
--      user/file/multi/child field, or a list_code with no active catalogue
--      value, can never be queued offline.
--   68 One unified Outbox event per register change (register.created/updated/
--      approved/voided), deduped by record version and change hash, folded into
--      the existing outbound trigger (no new trigger, echo-guarded). The
--      automated acceptance suite enumerates every enabled definition and every
--      record type for PMO-authorized-only and project A/B isolation.
-- Mirror: db/sql/999711_centralization_demix_field_acceptance.sql (byte-identical).

SELECT set_config('app.region_ids', '*', true);

-- ---------------------------------------------------------------------------
-- 1. Generic de-mix columns on the one field catalogue
-- ---------------------------------------------------------------------------
ALTER TABLE register_fields
  ADD COLUMN IF NOT EXISTS applies_to_types text[] NOT NULL DEFAULT ARRAY[]::text[],
  ADD COLUMN IF NOT EXISTS deprecated_by text;
COMMENT ON COLUMN register_fields.applies_to_types IS
  '999711: record types this field belongs to; empty = every type (and legacy untyped records). The API refuses a typed write of a field outside its types and the form hides it.';
COMMENT ON COLUMN register_fields.deprecated_by IS
  '999711: single source replacing this duplicated field, as register_key or register_key.record_type or register_key.field. The stored value is kept and readable; the form hides the field.';
COMMENT ON COLUMN register_definitions.site_optional_types IS
  'Record types of a site-scoped register that have no site (global rows), for example warehouse PL/OPEN/ADJ and car_dispatcher vehicle. Generalized by 999711: rules.site_link=''optional'' additionally allows a record of any type to carry a site or none (benefits, lessons, EHS certificates, PPE).';

CREATE OR REPLACE FUNCTION reg_field_applies(p_key text, p_code text, p_type text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public AS $$
  SELECT coalesce((SELECT cardinality(f.applies_to_types) = 0 OR p_type IS NULL OR p_type = ANY (f.applies_to_types)
                     FROM public.register_fields f
                    WHERE f.register_key = p_key AND f.code = p_code AND f.is_active), true)
$$;

-- ---------------------------------------------------------------------------
-- 2. Generalized site link: rules.site_link = 'optional' (patch in place)
-- ---------------------------------------------------------------------------
DO $$
DECLARE def text; anchor text := '  no_site := NOT d.site_scoped OR coalesce(p_record_type = ANY (d.site_optional_types), false);';
BEGIN
  def := pg_get_functiondef('public.reg_save_record(text,uuid,int,uuid,text,jsonb,jsonb,uuid,boolean)'::regprocedure);
  IF position('site_link' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '999711: reg_save_record no_site anchor not found'; END IF;
    EXECUTE replace(def, anchor, anchor || E'\n  -- 999711: an optional site link may carry a site or none; a site-optional type still forbids one.\n  IF coalesce(d.rules ->> ''site_link'', '''') = ''optional'' AND p_site IS NULL\n     AND NOT coalesce(p_record_type = ANY (d.site_optional_types), false) THEN no_site := true; END IF;');
  END IF;
END $$;


-- The same optional-site rule in template import staging: a blank Site ID is a
-- global row for site_link='optional'; a supplied Site ID still links the site.
DO $$
DECLARE def text; anchor text := '  no_site := NOT d.site_scoped OR coalesce(rtype = ANY (d.site_optional_types), false);';
BEGIN
  def := pg_get_functiondef('public.imp_stage_register_row(text,jsonb,jsonb,jsonb,uuid,text,int[],int[],int[],int[])'::regprocedure);
  IF position('site_link' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '999711: imp_stage_register_row no_site anchor not found'; END IF;
    EXECUTE replace(def, anchor, anchor || E'\n  IF coalesce(d.rules ->> ''site_link'', '''') = ''optional'' AND scode IS NULL\n     AND NOT coalesce(rtype = ANY (d.site_optional_types), false) THEN no_site := true; END IF;');
  END IF;
END $$;

UPDATE register_definitions
   SET rules = rules || '{"site_link": "optional"}'::jsonb
 WHERE register_key IN ('benefits_realization', 'benefit_reviews', 'lessons_learned', 'ehs_certificates', 'ppe_issues',
                        'risks', 'meetings', 'contract_boq', 'tenders');

-- Matrix-only / scope rows are never offline registers and never a record source.
UPDATE register_definitions
   SET rules = rules || '{"offline_allowed": false, "matrix_only": true}'::jsonb
 WHERE register_key IN ('daily_plan', 'procurement_hlc');

-- ---------------------------------------------------------------------------
-- 3. New link/owner fields (additive; existing data untouched)
-- ---------------------------------------------------------------------------
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order) VALUES
  ('tools_equipment', 'asset_record_id', 'Asset', 'الأصل', 'text', false, false, false, NULL, false, 'Links', 15),
  ('incidents', 'safety_owner', 'Safety Owner', 'مسؤول السلامة', 'user', false, false, false, NULL, true, 'Owners', 45),
  ('incidents', 'security_owner', 'Security Owner', 'مسؤول الأمن', 'user', false, false, false, NULL, true, 'Owners', 46),
  ('tenders', 'contract_boq_record_id', 'Contract / BOQ', 'العقد / بنود الكميات', 'text', false, false, false, NULL, false, 'Award', 165),
  ('contract_boq', 'tender_record_id', 'Tender', 'المناقصة', 'text', false, false, false, NULL, false, 'Links', 115),
  ('warranty_dlp', 'acceptance_record_id', 'Acceptance Test', 'اختبار القبول', 'text', false, false, false, NULL, false, 'Links', 145),
  ('quality', 'acceptance_record_id', 'Acceptance Test', 'اختبار القبول', 'text', false, false, false, NULL, false, 'Links', 175)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_sections (register_key, name_en, name_ar, sort_order)
SELECT v.register_key, v.name_en, v.name_ar, v.sort_order
  FROM (VALUES
    ('incidents', 'Owners', 'المسؤولون', 45),
    ('tools_equipment', 'Links', 'الروابط', 15),
    ('contract_boq', 'Links', 'الروابط', 115),
    ('warranty_dlp', 'Links', 'الروابط', 145),
    ('quality', 'Links', 'الروابط', 175),
    ('benefits_realization', 'Legacy (single source: benefit_reviews)', 'قديم (المصدر الوحيد: مراجعات المنافع)', 900),
    ('permits_hse', 'Legacy PTW checks (single source: permit_to_work)', 'فحوص قديمة (المصدر الوحيد: تصريح العمل)', 900),
    ('corrective_work_orders', 'Legacy payment (single source: invoices)', 'دفع قديم (المصدر الوحيد: الفواتير)', 900)
  ) AS v(register_key, name_en, name_ar, sort_order)
 WHERE NOT EXISTS (SELECT 1 FROM register_sections s WHERE s.register_key = v.register_key AND s.name_en = v.name_en);

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('tools_equipment', 'asset_record_id', 'tools_equipment', 'asset', true, ARRAY['equipment_no', 'name']::text[], false, 999710),
  ('tenders', 'contract_boq_record_id', 'contract_boq', NULL::text, false, ARRAY['boq_no', 'item_desc']::text[], false, 999711),
  ('contract_boq', 'tender_record_id', 'tenders', NULL::text, false, ARRAY['tender_no', 'title']::text[], false, 999712),
  ('warranty_dlp', 'acceptance_record_id', 'acceptance_tests', NULL::text, true, ARRAY['test_no', 'test_type']::text[], false, 999713),
  ('quality', 'acceptance_record_id', 'acceptance_tests', NULL::text, true, ARRAY['test_no', 'test_type']::text[], false, 999714)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
  AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
ON CONFLICT (register_key, field_code) DO NOTHING;

-- ---------------------------------------------------------------------------
-- 4. Record types + field applicability + deprecated duplicates, per area
-- ---------------------------------------------------------------------------
-- tools_equipment: asset is the master; custody/calibration are events on an
-- asset; a generator is an asset whose generator section applies.
UPDATE register_definitions SET record_types = ARRAY['asset', 'custody', 'calibration', 'generator']
 WHERE register_key = 'tools_equipment';
UPDATE register_fields SET applies_to_types = ARRAY['asset', 'generator']
 WHERE register_key = 'tools_equipment'
   AND code IN ('equipment_no', 'name', 'category', 'manufacturer', 'model', 'serial_no', 'equipment_status');
UPDATE register_fields SET applies_to_types = ARRAY['custody', 'asset', 'generator']
 WHERE register_key = 'tools_equipment' AND code IN ('custodian', 'custody_date');
UPDATE register_fields SET applies_to_types = ARRAY['calibration', 'asset', 'generator']
 WHERE register_key = 'tools_equipment'
   AND code IN ('due_kind', 'last_checked_date', 'next_due_date', 'certificate_no');
UPDATE register_fields SET applies_to_types = ARRAY['generator']
 WHERE register_key = 'tools_equipment' AND code LIKE 'gen\_%';
UPDATE register_fields SET applies_to_types = ARRAY['custody', 'calibration']
 WHERE register_key = 'tools_equipment' AND code = 'asset_record_id';

-- incidents: safety and security are separate owners on separate types.
UPDATE register_definitions SET record_types = ARRAY['safety', 'security']
 WHERE register_key = 'incidents';
UPDATE register_fields SET applies_to_types = ARRAY['safety']
 WHERE register_key = 'incidents' AND code IN ('safety_owner', 'injured_count', 'permit_id');
UPDATE register_fields SET applies_to_types = ARRAY['security']
 WHERE register_key = 'incidents' AND code = 'security_owner';

-- contractors: company = party master, team = crew, contract = the contract.
-- The company record's contract fields are the legacy copy; the contract record
-- (projected to external_party_contracts) is the single source.
UPDATE register_fields SET deprecated_by = 'contractors.contract', in_list = false
 WHERE register_key = 'contractors' AND code IN ('contract_ref', 'contract_start', 'contract_end')
   AND section = 'Contract';
UPDATE register_fields SET applies_to_types = ARRAY['company']
 WHERE register_key = 'contractors' AND code IN ('contractor_name', 'company_type', 'company_status');
UPDATE register_fields SET applies_to_types = ARRAY['team']
 WHERE register_key = 'contractors'
   AND code IN ('team_name', 'team_type', 'specialization', 'more_specializations',
                'safety_cert_expiry', 'team_lead_user', 'team_status');
-- a contract record names its company through the same contractor field
UPDATE register_fields SET applies_to_types = ARRAY['team', 'contract']
 WHERE register_key = 'contractors' AND code = 'contractor';
UPDATE register_fields SET applies_to_types = ARRAY['contract']
 WHERE register_key = 'contractors'
   AND code IN ('contract_scopes', 'contract_status', 'contract_ref', 'contract_start', 'contract_end');

-- permits_hse is the site permit; permit_to_work owns the work checks.
UPDATE register_fields
   SET deprecated_by = 'permit_to_work', in_list = false,
       section = 'Legacy PTW checks (single source: permit_to_work)'
 WHERE register_key = 'permits_hse'
   AND code IN ('jsa_tra', 'toolbox_talk', 'work_at_height', 'lifting_plan', 'loto', 'rescue_plan');
UPDATE register_fields SET deprecated_by = 'permits_hse.na_approved_by_user', in_list = false
 WHERE register_key = 'permits_hse' AND code = 'na_approved_by';

-- benefits: the benefit is the plan/target; benefit_reviews own realized value
-- and review dates. The benefit fields stay as the legacy fallback read.
UPDATE register_fields
   SET deprecated_by = 'benefit_reviews', in_list = false,
       section = 'Legacy (single source: benefit_reviews)'
 WHERE register_key = 'benefits_realization'
   AND code IN ('realized_value', 'last_review_date', 'next_review_date');

-- corrective work orders: execution is this register; payment is invoices,
-- order numbers are procurement, contract reference is contract_boq/contractors.
UPDATE register_fields
   SET deprecated_by = 'invoices', in_list = false,
       section = 'Legacy payment (single source: invoices)'
 WHERE register_key = 'corrective_work_orders' AND code IN ('claimed_amount', 'paid_amount', 'payment_state');
UPDATE register_fields SET deprecated_by = 'procurement', in_list = false
 WHERE register_key = 'corrective_work_orders' AND code IN ('pr_no', 'po_no');
UPDATE register_fields SET deprecated_by = 'contract_boq', in_list = false
 WHERE register_key = 'corrective_work_orders' AND code = 'contract_ref';

-- hlc execution vs procurement_hlc matrix row: request fields are derived from
-- the scope-HLC procurement record (0042); name that source explicitly.
UPDATE register_fields SET deprecated_by = 'procurement'
 WHERE register_key = 'hlc' AND code IN ('pr_no', 'hlc_approval_date', 'procurement_record_id', 'request_no', 'request_date');

-- tenders award / contract_boq priced lines / procurement order: one source each.
UPDATE register_fields SET deprecated_by = 'contractors.contract', in_list = false
 WHERE register_key = 'contract_boq' AND code = 'contract_ref';
UPDATE register_fields SET deprecated_by = 'procurement', in_list = false
 WHERE register_key = 'warehouse' AND code IN ('pr_no', 'po_wo_no', 'order_contractor');

-- quality inspection/NCR vs acceptance_tests measurement vs warranty_dlp claim:
-- acceptance result lives in acceptance_tests; warranty dates in warranty_dlp.
UPDATE register_fields SET deprecated_by = 'acceptance_tests', in_list = false
 WHERE register_key = 'corrective_work_orders' AND code IN ('esar_no', 'esar_result', 'esar_date', 'esar_acceptor_ref');

-- ---------------------------------------------------------------------------
-- 5. One source / section owners, declared on each definition
-- ---------------------------------------------------------------------------
UPDATE register_definitions d
   SET rules = d.rules || v.extra
  FROM (VALUES
    ('contractors', '{"single_source": {"company": "contractors.company", "team": "contractors.team", "contract": "contractors.contract"}}'::jsonb),
    ('permits_hse', '{"single_source": {"site_permit": "permits_hse", "work_checks": "permit_to_work"}}'::jsonb),
    ('permit_to_work', '{"single_source": {"work_permit_and_checks": "permit_to_work", "site_permit": "permits_hse"}}'::jsonb),
    ('benefits_realization', '{"single_source": {"benefit_plan_target": "benefits_realization", "realized_value_and_reviews": "benefit_reviews"}}'::jsonb),
    ('benefit_reviews', '{"single_source": {"realized_value_and_reviews": "benefit_reviews"}}'::jsonb),
    ('tools_equipment', '{"single_source": {"asset": "tools_equipment.asset", "custody": "tools_equipment.custody", "calibration": "tools_equipment.calibration", "generator": "tools_equipment.generator"}}'::jsonb),
    ('incidents', '{"single_source": {"safety": "incidents.safety", "security": "incidents.security"}, "owner_by_type": {"safety": "safety_owner", "security": "security_owner"}}'::jsonb),
    ('corrective_work_orders', '{"single_source": {"execution": "corrective_work_orders", "cost": "corrective_work_orders.Cost", "payment": "invoices", "performance": "corrective_work_orders.Subcontractor Performance", "order": "procurement", "contract": "contract_boq"}, "section_owners": {"Cost": "corrective_work_orders", "Payment": "invoices", "Subcontractor Performance": "corrective_work_orders"}}'::jsonb),
    ('hlc', '{"single_source": {"fiber_execution": "hlc", "purchase_request": "procurement", "matrix_row": "procurement_hlc"}}'::jsonb),
    ('procurement_hlc', '{"single_source": {"matrix_row_only": "procurement_hlc", "purchase_request": "procurement", "fiber_execution": "hlc"}}'::jsonb),
    ('daily_plan', '{"single_source": {"plan": "daily_plan", "actuals": "site_daily_reports"}}'::jsonb),
    ('site_daily_reports', '{"single_source": {"actuals": "site_daily_reports", "plan": "daily_plan"}}'::jsonb),
    ('tenders', '{"single_source": {"award_decision": "tenders", "priced_lines": "contract_boq", "order": "procurement"}}'::jsonb),
    ('contract_boq', '{"single_source": {"priced_lines": "contract_boq", "award_decision": "tenders", "order": "procurement", "contract": "contractors.contract"}}'::jsonb),
    ('procurement', '{"single_source": {"order": "procurement", "award_decision": "tenders", "priced_lines": "contract_boq"}}'::jsonb),
    ('quality', '{"single_source": {"inspection_snag_ncr": "quality", "acceptance_measurement": "acceptance_tests", "warranty_claim": "warranty_dlp"}}'::jsonb),
    ('acceptance_tests', '{"single_source": {"acceptance_measurement": "acceptance_tests", "inspection_snag_ncr": "quality", "warranty_claim": "warranty_dlp"}}'::jsonb),
    ('warranty_dlp', '{"single_source": {"warranty_claim": "warranty_dlp", "acceptance_measurement": "acceptance_tests", "inspection_snag_ncr": "quality"}}'::jsonb),
    ('lessons_learned', '{"single_source": {"lesson": "lessons_learned"}}'::jsonb),
    ('ehs_certificates', '{"single_source": {"certificate": "ehs_certificates"}}'::jsonb),
    ('ppe_issues', '{"single_source": {"ppe_issue": "ppe_issues"}}'::jsonb)
  ) AS v(register_key, extra)
 WHERE d.register_key = v.register_key;

-- ---------------------------------------------------------------------------
-- 6. Benefits read overlay: realized/review values come from the latest review
--    when one exists; the legacy stored values remain the fallback (no loss).
-- ---------------------------------------------------------------------------
DO $$
DECLARE def text;
BEGIN
  def := pg_get_functiondef('public.reg_data_for(uuid,text,text,uuid,jsonb)'::regprocedure);
  IF position('benefit_reviews' IN def) = 0 THEN
    IF position('  RETURN out;' IN def) = 0 THEN RAISE EXCEPTION '999711: reg_data_for RETURN anchor not found'; END IF;
    EXECUTE replace(def, '  RETURN out;', $patch$  IF p_key = 'benefits_realization' THEN
    -- 999711: benefit_reviews is the single source of realized value / review dates.
    out := coalesce((SELECT out || jsonb_strip_nulls(jsonb_build_object(
             'realized_value', CASE WHEN rv.data ? 'realized_value' THEN rv.data -> 'realized_value' END,
             'last_review_date', rv.data -> 'review_date',
             'next_review_date', rv.data -> 'next_review_date'))
      FROM public.register_records rv
     WHERE rv.register_key = 'benefit_reviews' AND rv.state = 'approved' AND rv.is_current
       AND rv.data ->> 'benefit_id' = p_entity::text
     ORDER BY rv.data ->> 'review_date' DESC NULLS LAST, rv.version_no DESC
     LIMIT 1), out);
  END IF;
  RETURN out;$patch$);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 7. One unified Outbox event per register change, no echo (item 68)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION reg_emit_change_row(p_op text, p_old public.register_records, p_new public.register_records)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
DECLARE
  ev text; subj jsonb; dedupe text; prior text; proj uuid;
BEGIN
  IF public.app_is_seeding() THEN RETURN; END IF;
  IF coalesce(current_setting('app.automation_emit', true), '') = '1' THEN RETURN; END IF;
  IF to_regprocedure('public.automation_emit_event(text,text,jsonb,text)') IS NULL THEN RETURN; END IF;
  IF p_op = 'INSERT' THEN
    ev := 'created';
  ELSE
    IF p_old.data IS NOT DISTINCT FROM p_new.data AND p_old.state IS NOT DISTINCT FROM p_new.state
       AND p_old.record_type IS NOT DISTINCT FROM p_new.record_type
       AND p_old.site_id IS NOT DISTINCT FROM p_new.site_id THEN
      RETURN;
    END IF;
    ev := CASE WHEN p_new.state = 'approved' AND p_old.state IS DISTINCT FROM 'approved' THEN 'approved'
               WHEN p_new.state = 'voided' AND p_old.state IS DISTINCT FROM 'voided' THEN 'voided'
               ELSE 'updated' END;
  END IF;
  SELECT s.project_id INTO proj FROM public.sites s WHERE s.id = p_new.site_id;
  subj := jsonb_build_object(
    'register_key', p_new.register_key, 'record_type', p_new.record_type,
    'record_id', p_new.entity_id::text, 'version_id', p_new.id::text,
    'version_no', p_new.version_no, 'version', p_new.version, 'state', p_new.state,
    'site_id', p_new.site_id::text, 'region_id', p_new.region_id,
    'project_id', proj::text, 'is_global', p_new.is_global);
  dedupe := 'register:' || p_new.register_key || ':' || p_new.entity_id::text || ':' || p_new.id::text
            || ':v' || p_new.version::text || ':' || ev || ':'
            || md5(coalesce(p_new.data::text, '') || '|' || p_new.state || '|' || coalesce(p_new.record_type, ''));
  subj := subj || jsonb_build_object('occurrence_key', dedupe);
  prior := coalesce(current_setting('app.automation_emit', true), '');
  BEGIN
    PERFORM public.automation_emit_event('register', ev, subj, dedupe);
  EXCEPTION WHEN OTHERS THEN
    NULL;
  END;
  PERFORM set_config('app.automation_emit', prior, true);
END $$;

-- Fold into the existing outbound trigger function (trigger budget unchanged):
-- emit before the outbound-sending switch, after the 9880 feed dispatch.
DO $$
DECLARE def text; anchor text := '  IF NOT public.outbound_enabled_now() THEN RETURN NEW; END IF;';
BEGIN
  def := pg_get_functiondef('public.outbound_on_register_record()'::regprocedure);
  IF position('reg_emit_change_row' IN def) = 0 THEN
    IF position(anchor IN def) = 0 THEN RAISE EXCEPTION '999711: outbound_on_register_record anchor not found'; END IF;
    EXECUTE replace(def, anchor,
      '  IF TG_OP = ''UPDATE'' THEN PERFORM public.reg_emit_change_row(TG_OP, OLD, NEW); ELSE PERFORM public.reg_emit_change_row(TG_OP, NULL, NEW); END IF;' || E'\n' || anchor);
  END IF;
END $$;

DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY['reg_field_applies(text,text,text)',
                           'reg_emit_change_row(text,public.register_records,public.register_records)'] LOOP
    EXECUTE format('ALTER FUNCTION public.%s OWNER TO pmis_definer', f);
    EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC', f);
  END LOOP;
END $$;

INSERT INTO audit_log (action, entity_type, entity_id, after, reason)
VALUES ('centralization_demix_applied', 'workflow', NULL,
        jsonb_build_object('migration', '999711', 'items', jsonb_build_array(66, 67, 68)),
        'Centralization items 66-68: de-mixed registers, Field mode server validation, one event per change (migration 999711).');
