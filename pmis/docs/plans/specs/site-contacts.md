# Site Contacts register (C6, migration 0551)

Status: built (migration 0551, mirror `db/sql/550_site_contacts.sql`, contract 0.15.373). Source: item C6, agreed 2026-11-26; read scope as the Acquisition register ("inherit the acquisition register's read scope per region").

## Requirement
1. One book of the people a site depends on (landlord, municipality, security, GECOL, HLC, contractor contacts), linked to the registers that need them, so a site access request can name several parties.
2. Reuse what exists: `external_parties` (the company of the Contractors list, no second company list), sites and regions (row scope), the register framework (records, two approval levels, Matrix row, field settings, import template, audit), the list catalogue, `register_links` (0409).
3. Additive. No role or region change, no grant beyond the view right below.

## Built
- List `ContactRole` (Settings > Dropdown lists: add, rename, reorder, hide; codes never change).
- Register `site_contacts`: site-scoped, several per site, two levels (L1 Data Entry, L2 Data Reviewer and Approver). The Matrix row starts empty (the 0076 convention): the admin names who enters and approves; a level with nobody goes to the System Admins' inbox.
- Fields: name, role, company (a company of the Contractors list), organization (free text, filled from the company), phone, second phone, e-mail, other sites it serves, links to the acquisition, permit, GECOL and HLC record, access note, valid to, remark.
- Row trigger `site_contacts_rules` (entry only, only for a changed value): organization filled from the company when empty; e-mail trimmed and lower case. Refused: an e-mail that does not look like an address, a phone with anything but digits (plus a leading +, spaces, dashes), a company that is not an active company, a link id that is not a uuid.
- The check that a link points to a current record of the right register and site is the generic one of `register_links`, declared with enforce off: nothing is refused until the admin switches it on in Settings.
- Read scope: the module `site_contacts` gets the view right for exactly the profiles that already view Acquisition. No create, edit, approve or other right is given.
- Nav catalogue key, import template, the Settings data reset part, the register links declaration, export master layout, Related records panel entries (`docs/reference/relations-map.md`).

## Tests
`apps/api/test/site-contacts.test.ts` (listing with two levels, role list, template and links declaration; no Matrix holder seeded; organization filled from the company, lower-case e-mail, refusals on entry; refusal without the module grant). Needs PostgreSQL.
