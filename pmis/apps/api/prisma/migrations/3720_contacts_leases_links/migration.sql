-- 3720_contacts_leases_links (R3-C, contract 0.15.3720): contacts and leases tied together. Additive; nothing is deleted, no table, no grant, no permission.
-- Mirror: db/sql/3720_contacts_leases_links.sql (kept byte-identical with prisma/migrations/3720_contacts_leases_links/migration.sql).
-- Stacked on #1247 (site_contacts is the one contacts register, 1141) with #975 (site_leases, 1143) merged in.
--   1. Site Leases > Stakeholder now points at Site Contacts (1141 did this for Permits and Issue Log; 1143 still declared the hidden directory).
--   2. Site Leases gets its rent terms: rent amount (LYD, as Invoices), rent frequency (list RentFrequency, Settings > Dropdown lists) and escalation percent. Optional, in the Lease section.
--   3. Acquisition gets a lease link (lease_record_id -> site_leases): the lease dates are read from the linked lease in the Related records panel. The Acquisition lease dates stay as they are
--      (the expiry radar and the feeds read them), nothing is copied or removed.
--   4. Rf_design and Acquisition get an owner-contact link to Site Contacts (new optional fields, same site). The 1088 company-contact pickers stay as they are.
--   The links are declared with enforce = false, like every declared link; switch them on in Settings > Register links after the orphan check.
SELECT set_config('app.region_ids', '*', true);

-- 1. the lease Stakeholder field follows the contacts merge
UPDATE register_links SET target_register = 'site_contacts', same_site = false, label_fields = ARRAY['contact_name', 'contact_role']
 WHERE register_key = 'site_leases' AND field_code = 'stakeholder_id' AND target_register = 'stakeholder_directory'
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'site_contacts');

-- 2. rent terms
INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('RentFrequency', 'Rent payment frequency', 'دورية دفع الإيجار', false, 'pending', false, 'How often the rent of a site lease falls due (R3-C).')
ON CONFLICT (code) DO NOTHING;
INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('RentFrequency', 'Monthly', 'Monthly', 'شهري', 10),
  ('RentFrequency', 'Quarterly', 'Quarterly', 'ربع سنوي', 20),
  ('RentFrequency', 'SemiAnnual', 'Every six months', 'نصف سنوي', 30),
  ('RentFrequency', 'Annual', 'Annual', 'سنوي', 40),
  ('RentFrequency', 'OneOff', 'One payment', 'دفعة واحدة', 50)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
SELECT v.* FROM (VALUES
  ('site_leases', 'rent_amount', 'Rent amount (LYD)', 'مبلغ الإيجار (دينار)', 'number', false, false, false, NULL::jsonb, false, 'Lease', 72, NULL),
  ('site_leases', 'rent_frequency', 'Rent frequency', 'دورية الإيجار', 'list_code', false, false, false, NULL::jsonb, false, 'Lease', 74, 'RentFrequency'),
  ('site_leases', 'escalation_pct', 'Yearly escalation (%)', 'الزيادة السنوية (%)', 'number', false, false, false, '{"format": "percentage"}'::jsonb, false, 'Lease', 76, NULL)
) AS v(register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'site_leases')
ON CONFLICT (register_key, code) DO NOTHING;

-- 3 and 4. new optional link fields (text, hold the id of the picked record), next to the old fields, which stay as they are
INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order)
SELECT v.register_key, v.code, v.label_en, v.label_ar, 'text', false, false, false, NULL::jsonb, false,
       coalesce((SELECT f.section FROM register_fields f WHERE f.register_key = v.register_key ORDER BY f.sort_order DESC, f.code DESC LIMIT 1), 'Links'),
       coalesce((SELECT max(f.sort_order) FROM register_fields f WHERE f.register_key = v.register_key), 0) + 5
  FROM (VALUES
  ('acquisition', 'lease_record_id', 'Site lease', 'عقد إيجار الموقع'),
  ('acquisition', 'owner_contact_record_id', 'Owner contact (Site Contacts)', 'جهة اتصال المالك (جهات اتصال الموقع)'),
  ('rf_design', 'site_owner_contact_record_id', 'Site owner contact (Site Contacts)', 'جهة اتصال مالك الموقع (جهات اتصال الموقع)')
) v(register_key, code, label_en, label_ar)
WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.register_key)
ON CONFLICT (register_key, code) DO NOTHING;

INSERT INTO register_links (register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
SELECT v.* FROM (VALUES
  ('acquisition', 'lease_record_id', 'site_leases', NULL, true, ARRAY['landlord_name', 'lease_status', 'lease_start', 'lease_end'], false, 600),
  ('acquisition', 'owner_contact_record_id', 'site_contacts', NULL, true, ARRAY['contact_name', 'contact_role'], false, 601),
  ('rf_design', 'site_owner_contact_record_id', 'site_contacts', NULL, true, ARRAY['contact_name', 'contact_role'], false, 602)
) AS v(register_key, field_code, target_register, target_record_type, same_site, label_fields, enforce, sort_order)
 WHERE EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = v.target_register)
   AND EXISTS (SELECT 1 FROM register_fields f WHERE f.register_key = v.register_key AND f.code = v.field_code)
ON CONFLICT (register_key, field_code) DO NOTHING;

SELECT tpl_sync_all();

-- 1141 hides the Stakeholder Directory, but it runs before 1142 creates the row on a fresh database: hide it again here (idempotent; rows, fields, template stay).
UPDATE register_definitions SET enabled = false WHERE register_key = 'stakeholder_directory' AND enabled;
UPDATE register_links SET target_register = 'site_contacts', label_fields = ARRAY['contact_name', 'contact_role']
 WHERE field_code = 'stakeholder_id' AND register_key IN ('permits_hse', 'issues') AND target_register = 'stakeholder_directory';
