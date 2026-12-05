-- 4110 (R-3 27a): rent terms on a site lease. Standard lease administration tracks the rent amount, the
-- payment frequency and the escalation; the register tracked none of them. Adds a RentFrequency list
-- catalogue (pending, like the GR-8 catalogues) and three optional fields. Stacked on the site_leases
-- branch (1139). Additive and idempotent. No new table for data, no grant, no permission or role change.
-- Mirror: db/sql/4110_site_leases_rent_terms.sql is kept identical to
-- prisma/migrations/4110_site_leases_rent_terms/migration.sql.

SELECT set_config('app.region_ids', '*', true);

INSERT INTO list_catalogues (code, name_en, name_ar, critical, status, allow_other, description) VALUES
  ('RentFrequency', 'Rent payment frequency', 'دورية دفع الإيجار', false, 'pending', false, 'How often the rent of a site lease is paid (R-3 27a).')
ON CONFLICT (code) DO NOTHING;

INSERT INTO list_values (catalogue_code, code, label_en, label_ar, sort_order) VALUES
  ('RentFrequency', 'Monthly', 'Monthly', 'شهري', 10),
  ('RentFrequency', 'Quarterly', 'Quarterly', 'ربع سنوي', 20),
  ('RentFrequency', 'Semiannual', 'Semiannual', 'نصف سنوي', 30),
  ('RentFrequency', 'Yearly', 'Yearly', 'سنوي', 40)
ON CONFLICT (catalogue_code, code) DO NOTHING;

INSERT INTO register_fields (register_key, code, label_en, label_ar, field_type, required, is_actual, derived, options, in_list, section, sort_order, list_catalogue) VALUES
  ('site_leases', 'rent_amount', 'Rent amount', 'قيمة الإيجار', 'number', false, false, false, NULL, true, 'Lease', 65, NULL),
  ('site_leases', 'rent_frequency', 'Payment frequency', 'دورية الدفع', 'list_code', false, false, false, NULL, false, 'Lease', 66, 'RentFrequency'),
  ('site_leases', 'escalation_pct', 'Escalation %', 'نسبة الزيادة السنوية %', 'number', false, false, false, NULL, false, 'Lease', 67, NULL)
ON CONFLICT (register_key, code) DO NOTHING;
