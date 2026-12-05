# Plan: LNK-20 custom field link type

1. Migration 4580 and mirror: enum value, value check, door validation keys, label function.
2. Prisma enum, contract 0.15.4580 (`data_type`, `validation`, `SiteDetail.custom_links`), regenerate `schema.d.ts`.
3. API: `custom_links` on the site detail; register definitions carry the link target; `/custom-links/label` and `/find`; import resolves link cells.
4. Web: site page, register record view and form (lookup box), EN/AR hint text.
5. Tests: source-text test of the migration and import, web tests for site, record view and lookup.
6. Rollout: no field has the type until created; existing data untouched.
