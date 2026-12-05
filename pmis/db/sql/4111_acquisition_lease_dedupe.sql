-- 4111 (R-3 2a): the lease lifecycle lives in the Site Leases register (1139), so the acquisition register
-- stops carrying the same facts twice. The three duplicated acquisition fields (ownership_type,
-- lease_expiry_date, site_handback_date) are hidden, not deleted: recorded data stays in the records and
-- the fields can be brought back from Settings. Stacked on the site_leases branch. Additive in effect
-- (a visibility change only). No table drop, no data delete, no grant, no permission or role change.
-- Mirror: db/sql/4111_acquisition_lease_dedupe.sql is kept identical to
-- prisma/migrations/4111_acquisition_lease_dedupe/migration.sql.

UPDATE register_fields SET is_active = false, required = false, in_list = false
 WHERE register_key = 'acquisition' AND code IN ('ownership_type', 'lease_expiry_date', 'site_handback_date');
