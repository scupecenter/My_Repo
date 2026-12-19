# One register, two perspectives

Procurement, warehouse, contracts, companies, contractors, tenders and tools each keep exactly one source of records. Companies and contractors share the single contractors register (company and team record types).

- **PMO perspective** (`?perspective=pmo`): a read-only portfolio rollup across the projects the caller is authorized for. The server refuses every write sent with this perspective, whatever the caller's grants, and offers no write action on the records it returns.
- **PMIS perspective** (`?perspective=pmis`): the project/site records, entered and approved through the existing register doors, scoped to the caller's authorized projects.

A site-scoped record reaches either perspective only when its site belongs to a project the caller is a member of, so one project's records never appear in another project's list, counts, search or direct link. Global master records (companies, contractors, contracts, tenders, warehouse items) belong to no project and remain visible by module permission alone, read-only from PMO.

`GET /registers/perspectives` lists the domains the caller may already view, with both perspective routes for each. Nothing is duplicated: both perspectives read the same register.
