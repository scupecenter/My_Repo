-- 5062_regulatory_permit_types: three regulatory permit types (frequency license, aviation height clearance, environmental permit) in Permits & HSE, and RF & Design fields that link to the permit record that holds each approval.
-- Mirror: db/sql/1140_regulatory_permit_types.sql (kept identical).
-- Row GR-9 of the build list. Additive only; no permission or security logic changes, no grant seeded.
-- Rollout (decRC-1): Applies to: Permits & HSE (new types, usable like every permit type) and RF & Design (three link fields, declared links with same-site check, enforce off). The old text fields frequency_license_ref and hld_ref are kept. NOT applied here, named follow-up: making each approval a condition of a phase gate. Gate conditions live in the workflow rules (phase_gate_rules.conditions) and change the workflow definition; the follow-up needs the choice of which gate each type blocks (default proposal: the gate before On-Air) and goes through the Settings gate editor, not a code change.
SELECT set_config('app.region_ids', '*', true);

INSERT INTO permit_types (code, name_ar, kind, has_expiry, sort_order, is_active) VALUES
  ('Frequency License',        'ترخيص التردد',       'permit', true, 410, true),
  ('Aviation Height Clearance', 'تصريح ارتفاع الطيران', 'permit', true, 420, true),
  ('Environmental Permit',     'تصريح بيئي',          'permit', true, 430, true)
ON CONFLICT (code) DO NOTHING;

-- RF & Design points at the permit record that holds the approval (the old frequency_license_ref and hld_ref text fields stay as they are).
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('rf_design', 'frequency_permit_id', 'Frequency License Permit', 'تصريح ترخيص التردد', 'text', false, false, false, NULL, false, 'MW', 345, NULL),
  ('rf_design', 'aviation_permit_id',  'Aviation Permit',          'تصريح الطيران',       'text', false, false, false, NULL, false, 'MW', 346, NULL),
  ('rf_design', 'environment_permit_id', 'Environmental Permit',   'التصريح البيئي',      'text', false, false, false, NULL, false, 'MW', 347, NULL)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order) VALUES
  ('rf_design', 'frequency_permit_id',   'permits_hse', NULL, true, ARRAY['permit_type', 'status'], false, 530),
  ('rf_design', 'aviation_permit_id',    'permits_hse', NULL, true, ARRAY['permit_type', 'status'], false, 531),
  ('rf_design', 'environment_permit_id', 'permits_hse', NULL, true, ARRAY['permit_type', 'status'], false, 532)
ON CONFLICT (register_key, field_code) DO NOTHING;
