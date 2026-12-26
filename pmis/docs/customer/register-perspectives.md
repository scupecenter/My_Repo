# One register, two perspectives

Procurement, warehouse, contracts, companies, contractors, tenders and tools each keep exactly one source of records. Companies and contractors share the single contractors register (company and team record types).

- **PMO perspective** (`?perspective=pmo`): a read-only portfolio rollup across the projects the caller is authorized for. The server refuses every write sent with this perspective, whatever the caller's grants, and offers no write action on the records it returns.
- **PMIS perspective** (`?perspective=pmis`): the project/site records, entered and approved through the existing register doors, scoped to the caller's authorized projects. Inside one project the same register is filtered to that project only (`?perspective=pmis&project_id=…`): a site-scoped record of another project is absent from the list, the counts, the search and the direct link alike, and naming a project the caller is not a member of returns no site-scoped record.

A site-scoped record reaches either perspective only when its site belongs to a project the caller is a member of, so one project's records never appear in another project's list, counts, search or direct link. Global master records (companies, contractors, contracts, tenders, warehouse items) belong to no project and remain visible by module permission alone, read-only from PMO.

`GET /registers/perspectives` lists the domains the caller may already view, with both perspective routes for each. Nothing is duplicated: both perspectives read the same register.

Every active register is also classified exactly once from its single definition — PMO central, project/site, or global master, with English and Arabic names — and the response names the shared dashboard/report scope. Classification is descriptive only: it creates no collective ownership, second register or second source, and a register is named only when the caller may already view its module. Dashboard and Report summarise the same scope as the registers: the PMO perspective reads the authorized projects and never writes, the PMIS perspective works inside the one project. A write sent with the PMO perspective on any classified register door or on a dashboard/report door is refused by the server, and an unknown perspective value on those doors is refused rather than ignored.
