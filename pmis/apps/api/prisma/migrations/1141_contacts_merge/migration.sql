-- 1095_contacts_merge (FINAL-R4, contract 0.15.1095): merge the duplicate contacts registers.
-- Mirror: db/sql/1095_contacts_merge.sql (kept byte-identical).
--
-- The Stakeholder Directory (1134) and Site Contacts (0551, C6) are the same book: the people a site or a permit depends on
-- (municipality, security, electricity, GECOL, HLC, landlord). One register stays: `site_contacts` (the older C6 register, site-scoped,
-- several per site, the richer fields and the links to the acquisition, permit, GECOL and HLC records; a contact that serves several
-- sites is entered once with its other-sites field). Additive, hide never delete:
--   1. `stakeholder_directory` is hidden: register_definitions.enabled = false (its rows, fields, template and Matrix row stay; a stored
--      link value keeps resolving through the register framework).
--   2. The Stakeholder fields of Permits & HSE and Issue Log (1134) now point at Site Contacts: register_links target_register
--      repointed, same_site false (a permit may name a contact of another site), labels from the site_contacts name/role/company.
--   3. The StakeholderCategory list stays in Settings > Dropdown lists for reference; ContactRole (0551) is the list a contact role uses.
-- No permission, grant, role, route or table change. Nothing is deleted.

SELECT set_config('app.region_ids', '*', true);

UPDATE register_definitions SET enabled = false WHERE register_key = 'stakeholder_directory';

UPDATE register_links SET target_register = 'site_contacts', label_fields = ARRAY['contact_name', 'contact_role']
 WHERE field_code = 'stakeholder_id' AND register_key IN ('permits_hse', 'issues') AND target_register = 'stakeholder_directory';

SELECT tpl_sync_all();
