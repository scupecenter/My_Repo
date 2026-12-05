# Site Leases contact link (REG-PROP-5, 4090)

After the contacts merge (1095, FINAL-R4) one contacts register stays: `site_contacts`; the Stakeholder Directory is hidden
(`enabled` false, never deleted). Every link that targeted the Directory moves to Site Contacts. 1095 repointed the
`stakeholder_id` fields of Permits & HSE and Issue Log; the Site Leases `stakeholder_id` link (declared by 1139 and 1155
while the Directory was the winner) was left pointing at the hidden register.

4090 repoints `site_leases.stakeholder_id` at `site_contacts`:

- `same_site` stays false: a lease may name a contact of another site.
- Labels come from the Site Contacts name and role (`contact_name`, `contact_role`), like the 1095 repoints.
- `enforce` stays as declared (off; the admin switches it on in Settings > Register links after the orphan check).
- The update is guarded (runs only when `site_contacts` exists) and idempotent, and it runs after both declarations in
  migration number order, so it wins on every database regardless of merge order.

No permission, grant, role, route or table change. Nothing is deleted; the Directory and its rows stay, hidden.

Test: `apps/api/test/site-leases-contact-link.test.ts`.
