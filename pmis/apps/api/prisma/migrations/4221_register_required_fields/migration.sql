-- 4221_register_required_fields
-- A-all-1(2): set required=true on the fields that must never be empty and are
-- known (or defaulted) at record creation, following the existing required
-- pattern (identity + key date + status). A required flag is enforced by
-- reg_clean_data on every save in entry, so it is the WRONG tool for a field
-- that is only known later, or that only applies to some kinds of a mixed-kind
-- register: those stay enforced by the kind-conditional validation code
-- (contractors: reg_validate_catalog / reg_validate_contractors_p4b; car
-- dispatcher and financial advances: the fa_rules entry trigger). See the plan
-- doc for the per-register reasoning.
SELECT set_config('app.region_ids', '*', true);

-- RF design: every design is for a site of a known type, and its TSSR review
-- always has a status (defaulted to Pending by 4220).
UPDATE register_fields SET required = true
 WHERE register_key = 'rf_design' AND code IN ('site_type', 'tssr_status');

-- Optical fiber: the fiber status always has a value (defaulted to Requested by 4220).
UPDATE register_fields SET required = true
 WHERE register_key = 'hlc' AND code = 'fiber_status';

-- Quality: the inspection result always has a value (defaulted to Pending by 4220).
UPDATE register_fields SET required = true
 WHERE register_key = 'quality' AND code = 'result';

-- Risks: the risk status always has a value (defaulted to Open by 4220).
UPDATE register_fields SET required = true
 WHERE register_key = 'risks' AND code = 'status';

SELECT tpl_sync_all();
