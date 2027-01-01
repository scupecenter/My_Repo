-- 4220_register_status_defaults
-- A-all-1(1): seed default_value for the status-like fields whose initial value is
-- obvious. A default is a form-only prefill on new records (the web form fills
-- every field that carries a default when a record is created); it never writes
-- to existing rows and never changes a value already saved.
-- Every UPDATE carries the same guard the admin door applies
-- (admin_reg_field_default_set): the value must be an ACTIVE code of the field's
-- own list catalogue, joined through the field's list_catalogue so no catalogue
-- name is hardcoded. If a catalogue value is renamed later, the UPDATE simply
-- no-ops instead of seeding a dead value.
SELECT set_config('app.region_ids', '*', true);

-- Procurement: a new order starts Active.
UPDATE register_fields f SET default_value = '"Active"'::jsonb
 WHERE f.register_key = 'procurement' AND f.code = 'order_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Active' AND v.is_active);

-- Issues: a new issue starts Open.
UPDATE register_fields f SET default_value = '"Open"'::jsonb
 WHERE f.register_key = 'issues' AND f.code = 'issue_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Open' AND v.is_active);

-- Permits: a new permit application starts Applied.
UPDATE register_fields f SET default_value = '"Applied"'::jsonb
 WHERE f.register_key = 'permits_hse' AND f.code = 'status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Applied' AND v.is_active);

-- Risks: a new risk starts Open.
UPDATE register_fields f SET default_value = '"Open"'::jsonb
 WHERE f.register_key = 'risks' AND f.code = 'status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Open' AND v.is_active);

-- Quality: a new inspection result starts Pending.
UPDATE register_fields f SET default_value = '"Pending"'::jsonb
 WHERE f.register_key = 'quality' AND f.code = 'result' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Pending' AND v.is_active);

-- Contractors, company rows: a new company starts Active.
UPDATE register_fields f SET default_value = '"Active"'::jsonb
 WHERE f.register_key = 'contractors' AND f.code = 'company_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Active' AND v.is_active);

-- Contractors, team rows: a new team starts Active.
UPDATE register_fields f SET default_value = '"Active"'::jsonb
 WHERE f.register_key = 'contractors' AND f.code = 'team_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Active' AND v.is_active);

-- Contractors, contract rows: a new contract starts Active.
UPDATE register_fields f SET default_value = '"Active"'::jsonb
 WHERE f.register_key = 'contractors' AND f.code = 'contract_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Active' AND v.is_active);

-- Optical fiber: a new fiber request starts Requested.
UPDATE register_fields f SET default_value = '"Requested"'::jsonb
 WHERE f.register_key = 'hlc' AND f.code = 'fiber_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Requested' AND v.is_active);

-- RF design: a new design's TSSR review starts Pending.
UPDATE register_fields f SET default_value = '"Pending"'::jsonb
 WHERE f.register_key = 'rf_design' AND f.code = 'tssr_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'Pending' AND v.is_active);

-- Car dispatcher, vehicle rows: a new vehicle starts available.
UPDATE register_fields f SET default_value = '"available"'::jsonb
 WHERE f.register_key = 'car_dispatcher' AND f.code = 'vehicle_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'available' AND v.is_active);

-- Car dispatcher, booking rows: a new booking starts requested.
UPDATE register_fields f SET default_value = '"requested"'::jsonb
 WHERE f.register_key = 'car_dispatcher' AND f.code = 'booking_state' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'requested' AND v.is_active);

-- Financial advances, advance rows: a new advance starts requested.
UPDATE register_fields f SET default_value = '"requested"'::jsonb
 WHERE f.register_key = 'financial_advances' AND f.code = 'advance_state' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'requested' AND v.is_active);

-- Tools and equipment: a newly registered tool starts InStore.
UPDATE register_fields f SET default_value = '"InStore"'::jsonb
 WHERE f.register_key = 'tools_equipment' AND f.code = 'equipment_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'InStore' AND v.is_active);

-- Warranty and DLP: a new warranty record starts with no claim.
UPDATE register_fields f SET default_value = '"None"'::jsonb
 WHERE f.register_key = 'warranty_dlp' AND f.code = 'claim_status' AND f.is_active
   AND EXISTS (SELECT 1 FROM list_values v WHERE v.catalogue_code = f.list_catalogue AND v.code = 'None' AND v.is_active);

SELECT tpl_sync_all();
