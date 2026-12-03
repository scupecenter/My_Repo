-- 4090_site_leases_contact_link (REG-PROP-5, contract 0.15.4090): repoint the Site Leases stakeholder link at Site Contacts.
-- Mirror: db/sql/4090_site_leases_contact_link.sql (kept byte-identical).
--
-- After the contacts merge (1095) one contacts register stays: `site_contacts` (the Stakeholder Directory is hidden, never deleted).
-- The site_leases.stakeholder_id link (declared by 1139 and 1155 while the Directory was the winner) still points at the hidden
-- register; repoint it at Site Contacts. same_site stays false (a lease may name a contact of another site); labels come from the
-- site_contacts name/role. Runs after both declarations in number order, so it wins on every database; guarded and idempotent.
-- Additive, hide never delete; enforce stays as declared (off until the admin switches it on after the orphan check).
-- No permission, grant, role, route or table change. Nothing is deleted.

UPDATE register_links SET target_register = 'site_contacts', label_fields = ARRAY['contact_name', 'contact_role']
 WHERE register_key = 'site_leases' AND field_code = 'stakeholder_id' AND target_register = 'stakeholder_directory'
   AND EXISTS (SELECT 1 FROM register_definitions d WHERE d.register_key = 'site_contacts');
