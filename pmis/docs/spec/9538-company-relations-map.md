# L8, company side: the relations map of a company (migration 9538)

Batch 5 (links and automation, plan `docs/plans/2026-11-28-companies-report-center-automation.md`): L8 "read-only relationship view of a site or company". The site side is 0859 (`site_relations_map`, `GET /registers/site-relations/{site_id}`, `SiteRelationsMap`). This spec is the company side. Contract 0.15.9538. Additive, read only: one function, no table, no grant, role or permission change. (L2, suggested links, is already built by #1772.)

## company_relations_map(party)

The same picture as `site_relations_map` (0859), drawn for a company. The records of the company are the current records that name it:

- the party of the record (`external_party_id`);
- the company's own record of the Companies register (its entity id is the party id, 0025);
- a declared link to the Companies register holding it (`register_links`, 0409).

`nodes`: the enabled registers with such records the caller may see (the register view and the region rule), each with `count` and `linked` (the register takes part in a declared link). `edges`: the active declared links whose source register is a node, with exact counts over the company's records: `rows` (a value in the link field), `resolved` (the value is a current record of the target the caller can see), `broken` (rows minus resolved). SECURITY INVOKER: row-level security applies as for the lists.

## API

`GET /registers/company-relations/{party_id}` (`getCompanyRelations`): the `{nodes, edges}` object, same shape as the site map. 422 on a bad uuid.

## Web

`/companies/:id` gains the Relations tab (`CompanyRelationsMap`): one row per link (source register, field, target register, linked and broken counts), the registers naming the company with their counts, and a broken count opens the link settings. Read only.

## Tests

- API `test/company-relations.test.ts`: nodes and the resolved edge for a company named by its own record and by a declared link; an unknown party is an empty map; a bad id is a 422.
- Web `pages/companyPage.test.tsx`: the Relations tab shows the registers naming the company.
