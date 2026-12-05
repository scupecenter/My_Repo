# Merge of the duplicate contacts registers (FINAL-R4, migration 1095)

The Stakeholder Directory (1134) and Site Contacts (0551, C6) are the same book: the people a site or a permit depends on. One register
stays: `site_contacts` (older, site-scoped, several per site, the richer fields and the record links; a contact that serves several sites
is entered once with its other-sites field).

- `stakeholder_directory` is hidden (`enabled` false): rows, fields, template, Matrix row and nav catalogue row stay (hidden, never
  deleted); the side menu, register forms and master layout no longer list it.
- The Stakeholder fields of Permits & HSE and Issue Log (1134) now point at Site Contacts (`register_links` repointed, same_site false,
  labels contact name and role).
- The StakeholderCategory list stays in Settings > Dropdown lists; a contact role uses ContactRole (0551).
- No permission, grant, role, route or table change; nothing is deleted. Record-level dedup is not needed: neither register has shipped,
  so no records exist to move.
