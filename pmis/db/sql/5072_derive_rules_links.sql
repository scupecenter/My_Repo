-- 5072_derive_rules_links: F8 + F9 + F12 (deep review 2026-12-05, area 4). Settings + one seed row; no code, no table, no grant or permission change.
-- Mirror: db/sql/5072_derive_rules_links.sql (kept identical to prisma/migrations/5072_derive_rules_links/migration.sql).
--
-- F8: gecol.procurement_record_id IS declared (1080:19) but both grid power derive rules seed "link_field": null (0363:14), so derive_values()
--   matches any latest approved procurement record on the site. Both rules now use link_field = 'procurement_record_id' (same as optical fiber);
--   site_fallback is true (the HLC pattern, 0363:16): the named order first, the site's latest approved order only when no order is named.
-- F9: all 14 seeded derive rules read from procurement (0363:14); the other declared links have no auto-read. 26 evident rules are seeded
--   (output = the linked record's label/code, found via the declared link field; site_fallback false -- only the linked record, never a
--   site match, the F8 lesson). 14 + 26 = 40 of the 60 the framework supports (derive-rules.service.ts:17). Seeded only where both registers
--   exist on current main and the label field is a real register field; everything else is listed in the PR body, not guessed:
--   * NOT seeded -- the framework forbids a rule that reads from the SAME register (admin_save_derive_rules, same_register), so the 4
--     self-register links have no rule: financial_advances.advance_id, financial_advances.parent_advance_id,
--     car_dispatcher.parent_booking_id, car_dispatcher.vehicle_id.
--   * NOT seeded -- the target (or source) register does not exist on current main, so the link itself is never created (its seed is
--     guarded by EXISTS): ncr_capa (hse_indicators.ncr_record_id, lessons_learned.ncr_record_id), stakeholder_directory
--     (site_leases.stakeholder_id), acceptance_tests (deliverables.acceptance_record_id), and the source registers hse_indicators,
--     site_leases, om_tickets (om_tickets.warranty_record_id), material_reconciliation (material_reconciliation.boq_record_id).
--   * JUDGEMENT CALLS (flagged for the auditor -- the link's label_fields name fields that do not exist as register fields, so the
--     evident identifying field of the target register is used instead): issues/meetings -> risks uses risk_id (the Risk ID; the link
--     says code/title, neither exists); dismantle.closing_rn_id -> warehouse uses doc_no (the record's document number; the link says
--     rn_no/dn_no, neither exists); warranty_dlp.as_built_record_id -> as_built uses configuration (the as-built label the other
--     as_built link uses; the link says code/name, neither exists); warranty_dlp.snag_record_id -> quality uses record_code (the
--     quality label the other quality link uses; the link says code/name, neither exists).
--   * The warehouse <- procurement contractor derive rule (shared with C3-02) already exists: warehouse_procurement_contractor was
--     seeded in 0363, so nothing is seeded for it here.
-- F12: change_control.affected_task_code -> task_definitions was never declared (field exists + validated, 0325:14-16, :44-48; sibling
--   deliverables.task_code IS declared, 1089:75-80). One seed row in register_table_links (source_key = 'task_definition', sort 90);
--   the picker, list and health checks come with it through register_links_of().
-- The settings update is idempotent (a re-run changes nothing and bumps no version) and asserts the same rules the admin save door
-- enforces (at most 60 rules, unique keys, unique output per target, both registers exist, source is another register's real field,
-- link_field is a declared link field of the target).
SELECT set_config('app.region_ids', '*', true);

DO $f9$
DECLARE
  cur jsonb; fixed jsonb; nr jsonb; v int;
  new_rules jsonb := '[
    {"key": "acquisition_contractor_name", "enabled": true, "target_register": "acquisition", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "owner_company_id", "site_fallback": false},
    {"key": "acquisition_permit_type", "enabled": true, "target_register": "acquisition", "output": "permits_hse_permit_type", "source_register": "permits_hse", "source": "permit_type", "link_field": "permit_id", "site_fallback": false},
    {"key": "acquisition_rf_design_site_type", "enabled": true, "target_register": "acquisition", "output": "rf_design_site_type", "source_register": "rf_design", "source": "site_type", "link_field": "rf_design_id", "site_fallback": false},
    {"key": "as_built_warehouse_doc_no", "enabled": true, "target_register": "as_built", "output": "warehouse_doc_no", "source_register": "warehouse", "source": "doc_no", "link_field": "warehouse_record_id", "site_fallback": false},
    {"key": "deliverables_contractor_name", "enabled": true, "target_register": "deliverables", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "contractor_id", "site_fallback": false},
    {"key": "daily_plan_contractor_name", "enabled": true, "target_register": "daily_plan", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "contractor_id", "site_fallback": false},
    {"key": "dismantle_warehouse_doc_no", "enabled": true, "target_register": "dismantle", "output": "warehouse_doc_no", "source_register": "warehouse", "source": "doc_no", "link_field": "closing_rn_id", "site_fallback": false},
    {"key": "incidents_permit_type", "enabled": true, "target_register": "incidents", "output": "permits_hse_permit_type", "source_register": "permits_hse", "source": "permit_type", "link_field": "permit_id", "site_fallback": false},
    {"key": "issues_risk_id", "enabled": true, "target_register": "issues", "output": "risks_risk_id", "source_register": "risks", "source": "risk_id", "link_field": "risk_entity_id", "site_fallback": false},
    {"key": "lessons_learned_incident_date", "enabled": true, "target_register": "lessons_learned", "output": "incidents_incident_date", "source_register": "incidents", "source": "incident_date", "link_field": "incident_id", "site_fallback": false},
    {"key": "lessons_learned_issue_no", "enabled": true, "target_register": "lessons_learned", "output": "issues_issue_no", "source_register": "issues", "source": "issue_no", "link_field": "issue_id", "site_fallback": false},
    {"key": "meetings_change_id", "enabled": true, "target_register": "meetings", "output": "change_control_change_id", "source_register": "change_control", "source": "change_id", "link_field": "change_id", "site_fallback": false},
    {"key": "meetings_issue_no", "enabled": true, "target_register": "meetings", "output": "issues_issue_no", "source_register": "issues", "source": "issue_no", "link_field": "issue_id", "site_fallback": false},
    {"key": "meetings_risk_id", "enabled": true, "target_register": "meetings", "output": "risks_risk_id", "source_register": "risks", "source": "risk_id", "link_field": "risk_id", "site_fallback": false},
    {"key": "readiness_handover_as_built_configuration", "enabled": true, "target_register": "readiness_handover", "output": "as_built_configuration", "source_register": "as_built", "source": "configuration", "link_field": "as_built_id", "site_fallback": false},
    {"key": "readiness_handover_quality_record_code", "enabled": true, "target_register": "readiness_handover", "output": "quality_record_code", "source_register": "quality", "source": "record_code", "link_field": "snag_record_id", "site_fallback": false},
    {"key": "rf_design_acquisition_candidate", "enabled": true, "target_register": "rf_design", "output": "acquisition_candidate", "source_register": "acquisition", "source": "candidate", "link_field": "acquisition_id", "site_fallback": false},
    {"key": "rf_design_contractor_name", "enabled": true, "target_register": "rf_design", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "site_owner_company_id", "site_fallback": false},
    {"key": "risks_contractor_name", "enabled": true, "target_register": "risks", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "contractor_id", "site_fallback": false},
    {"key": "risks_meeting_title", "enabled": true, "target_register": "risks", "output": "meetings_title", "source_register": "meetings", "source": "title", "link_field": "meeting_id", "site_fallback": false},
    {"key": "tools_equipment_contractor_name", "enabled": true, "target_register": "tools_equipment", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "contractor_id", "site_fallback": false},
    {"key": "tools_equipment_warehouse_doc_no", "enabled": true, "target_register": "tools_equipment", "output": "warehouse_doc_no", "source_register": "warehouse", "source": "doc_no", "link_field": "warehouse_record_id", "site_fallback": false},
    {"key": "warranty_dlp_as_built_configuration", "enabled": true, "target_register": "warranty_dlp", "output": "as_built_configuration", "source_register": "as_built", "source": "configuration", "link_field": "as_built_record_id", "site_fallback": false},
    {"key": "warranty_dlp_contractor_name", "enabled": true, "target_register": "warranty_dlp", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "contractor_record_id", "site_fallback": false},
    {"key": "warranty_dlp_quality_record_code", "enabled": true, "target_register": "warranty_dlp", "output": "quality_record_code", "source_register": "quality", "source": "record_code", "link_field": "snag_record_id", "site_fallback": false},
    {"key": "contract_boq_contractor_name", "enabled": true, "target_register": "contract_boq", "output": "contractors_contractor_name", "source_register": "contractors", "source": "contractor_name", "link_field": "contractor_record_id", "site_fallback": false}
  ]'::jsonb;
BEGIN
  SELECT value INTO cur FROM public.settings WHERE key = 'derive.rules';
  IF cur IS NULL OR jsonb_typeof(cur -> 'rules') <> 'array' THEN RAISE EXCEPTION '5072: derive.rules is missing or has no rules array'; END IF;
  v := coalesce((cur ->> 'version')::int, 0);
  -- F8: the two grid power rules use their declared link (procurement_record_id); site_fallback true: the named order first, the site fallback only when no order is named.
  SELECT jsonb_agg(CASE WHEN r ->> 'key' IN ('gecol_procurement_contractor', 'gecol_procurement_pr_no')
                         THEN r || '{"link_field": "procurement_record_id", "site_fallback": true}'::jsonb ELSE r END)
    INTO fixed FROM jsonb_array_elements(cur -> 'rules') r;
  -- F9: append the new rules whose key is not already there (a re-run adds none).
  FOR nr IN SELECT * FROM jsonb_array_elements(new_rules) LOOP
    IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(fixed) r WHERE r ->> 'key' = nr ->> 'key') THEN
      fixed := fixed || jsonb_build_array(nr);
    END IF;
  END LOOP;
  -- the admin save door's checks, on the merged list (fail loudly here, not on read).
  IF jsonb_array_length(fixed) > 60 THEN RAISE EXCEPTION '5072: more than 60 derive rules'; END IF;
  IF (SELECT count(*) FROM (SELECT DISTINCT r ->> 'key' AS k FROM jsonb_array_elements(fixed) r) d) <> jsonb_array_length(fixed)
    THEN RAISE EXCEPTION '5072: duplicate derive rule key'; END IF;
  IF (SELECT count(*) FROM (SELECT DISTINCT (r ->> 'target_register') || '.' || (r ->> 'output') AS o FROM jsonb_array_elements(fixed) r) d) <> jsonb_array_length(fixed)
    THEN RAISE EXCEPTION '5072: duplicate derive output per register'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(fixed) r
             WHERE NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'target_register')
                OR NOT EXISTS (SELECT 1 FROM public.register_definitions d WHERE d.register_key = r ->> 'source_register')
                OR r ->> 'source_register' = r ->> 'target_register')
    THEN RAISE EXCEPTION '5072: a derive rule names an unknown register or its own register'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(fixed) r
             WHERE r ->> 'source' <> 'external_party'
               AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'source_register' AND f.code = r ->> 'source' AND f.is_active))
    THEN RAISE EXCEPTION '5072: a derive rule names an unknown source field'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(fixed) r
             WHERE coalesce(r ->> 'link_field', '') <> ''
               AND NOT EXISTS (SELECT 1 FROM public.register_fields f WHERE f.register_key = r ->> 'target_register' AND f.code = r ->> 'link_field' AND f.is_active))
    THEN RAISE EXCEPTION '5072: a derive rule names an unknown link field'; END IF;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(fixed) r
             WHERE coalesce(r ->> 'link_field', '') <> ''
               AND NOT EXISTS (SELECT 1 FROM public.register_links k WHERE k.register_key = r ->> 'target_register' AND k.field_code = r ->> 'link_field' AND k.target_register = r ->> 'source_register'))
    THEN RAISE EXCEPTION '5072: a derive rule names a link field that is not a declared link to its source register'; END IF;
  IF fixed IS DISTINCT FROM cur -> 'rules' THEN
    UPDATE public.settings SET value = jsonb_build_object('rules', fixed, 'version', v + 1), updated_at = now() WHERE key = 'derive.rules';
  END IF;
END $f9$;

-- F12: declare change_control.affected_task_code -> task_definition (one seed row; the picker, list and health checks come with it).
INSERT INTO register_table_links (register_key, field_code, source_key, same_site, sort_order)
SELECT v.* FROM (VALUES ('change_control', 'affected_task_code', 'task_definition', false, 90)) v(register_key, field_code, source_key, same_site, sort_order)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, field_code) DO NOTHING;
