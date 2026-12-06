-- 4163_ah71a_register_link_enforce (contract 0.15.4163): switch the generic link check on where it has a rule to enforce (G-B03 of the registers best-practice review, 2026-12-05 §2.7).
-- Mirror: db/sql/4163_ah71a_register_link_enforce.sql (kept identical).
--
-- register_link_rules() (0409/0410, trigger b_register_links) is live but loops over zero enforced links: every seeded register_links row has
-- enforce = false, so the generic check — a current approved record of the target, of the declared record type when one is given, of the same
-- site when same_site, that the caller can see, passing the 0410 data filters — can never fire on seeded data. This flips enforce = true for
-- the 38 links where that rule is the rule the link already lives by, decided link by link from the evidence (not all 42 blindly):
--   * the five order links with a hand-written entry trigger that already requires an approved, active order of the site
--     (warehouse / dismantle / issues / quality / change_control . procurement_order_id) — the generic check refuses nothing the hand trigger
--     accepts, and the 0410 filters (not cancelled) are the picker's own.
--   * invoices.procurement_record_id — the hand trigger (0407) requires an approved order of the site; the generic check adds only the
--     0410 not-cancelled filter, which the picker already applies.
--   * car_dispatcher / financial_advances . procurement_record_id, vehicle_id, parent_booking_id, parent_advance_id, and gecol.procurement_record_id —
--     covered from entry by 4161 (same approved / same-assignment rules) or by the picker alone (gecol); the generic check is the same rule.
--   * the links with no hand-written trigger whose only writer is the picker, which offers approved targets only: lessons_learned.incident_id /
--     issue_id, incidents.permit_id, as_built.warehouse_record_id, meetings.issue_id / risk_id / change_id / procurement_record_id,
--     acquisition.permit_id / rf_design_id, rf_design.acquisition_id, readiness_handover.as_built_id / snag_record_id,
--     tools_equipment.warehouse_record_id, risks.meeting_id, contract_boq.procurement_record_id, warranty_dlp.as_built_record_id / snag_record_id.
--   * the eight contractor/company links — covered from entry by 4162 (current approved record, company type where declared, active party);
--     the generic check is the same rule minus the party check, which 4162 keeps.
-- The four links that stay enforce = false, with the reason:
--   * hlc.procurement_record_id — the value is a Procurement VERSION row id (reg_hlc_link_pr writes hlc_pr_set().record_id, 0063:178-184);
--     the generic check matches entity_id only, so it would refuse the auto-derived value. The HLC approval guard stays the check.
--   * financial_advances.advance_id — 0407 deliberately checks an APPROVED advance in entry and the DISBURSED rule at submit ("The 'disbursed'
--     rule at submit stays as it is"); the generic check would apply the 0410 data_in filter (advance_state disbursed / settlement_in_progress)
--     in entry, moving the disbursed rule earlier than designed.
--   * issues.risk_entity_id — the hand trigger (0322) and the picker accept any current, not voided risk; the generic check would require approved.
--   * dismantle.closing_rn_id — the hand trigger (0321) accepts a current, not voided, Received RN of the part's type; the generic check would
--     require approved.
-- The flip is the same UPDATE the Settings catalogue (0713, admin_register_link_catalogue_save) performs (enforce + rev), done here as a seed
-- because the catalogue save needs a signed-in admin, a reason and a version, which a migration has none of. No existing row is refused by this
-- migration: the trigger only fires when a link value changes on a row in entry, so old rows keep their values until they are edited. Nothing is
-- deleted; enforce stays switchable in Settings afterwards.
-- Additive; no table, no grant, no permission change, nothing deleted.
SELECT set_config('app.region_ids', '*', true);

DO $$
DECLARE n integer;
BEGIN
  UPDATE public.register_links SET enforce = true, rev = rev + 1
   WHERE NOT enforce AND (register_key, field_code) IN (
    ('warehouse', 'procurement_order_id'), ('dismantle', 'procurement_order_id'), ('issues', 'procurement_order_id'), ('quality', 'procurement_order_id'),
    ('change_control', 'procurement_order_id'), ('car_dispatcher', 'procurement_record_id'), ('financial_advances', 'procurement_record_id'),
    ('invoices', 'procurement_record_id'), ('gecol', 'procurement_record_id'),
    ('lessons_learned', 'incident_id'), ('lessons_learned', 'issue_id'), ('incidents', 'permit_id'),
    ('car_dispatcher', 'parent_booking_id'), ('financial_advances', 'parent_advance_id'),
    ('as_built', 'warehouse_record_id'), ('meetings', 'issue_id'), ('meetings', 'risk_id'), ('meetings', 'change_id'), ('meetings', 'procurement_record_id'),
    ('acquisition', 'permit_id'), ('acquisition', 'rf_design_id'), ('rf_design', 'acquisition_id'),
    ('readiness_handover', 'as_built_id'), ('readiness_handover', 'snag_record_id'),
    ('deliverables', 'contractor_id'), ('tools_equipment', 'contractor_id'), ('tools_equipment', 'warehouse_record_id'),
    ('daily_plan', 'contractor_id'), ('risks', 'contractor_id'), ('risks', 'meeting_id'),
    ('rf_design', 'site_owner_company_id'), ('acquisition', 'owner_company_id'),
    ('car_dispatcher', 'vehicle_id'),
    ('contract_boq', 'contractor_record_id'), ('contract_boq', 'procurement_record_id'),
    ('warranty_dlp', 'contractor_record_id'), ('warranty_dlp', 'as_built_record_id'), ('warranty_dlp', 'snag_record_id')
   );
  GET DIAGNOSTICS n = ROW_COUNT;
  RAISE NOTICE '4163: enforce = true for % register links (38 named; hlc.procurement_record_id, financial_advances.advance_id, issues.risk_entity_id and dismantle.closing_rn_id stay off by design)', n;
END $$;
