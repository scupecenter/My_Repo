# One register, two perspectives

Procurement, warehouse, contracts, companies, contractors, tenders and tools each keep exactly one source of records. Companies and contractors share the single contractors register (company and team record types).

- **PMO perspective** (`?perspective=pmo`): a read-only portfolio rollup across projects. It never writes.
- **PMIS perspective** (`?perspective=pmis`): the project/site records, entered and approved through the existing register doors.

`GET /registers/perspectives` lists the domains the caller may already view, with both perspective routes for each. Nothing is duplicated: both perspectives read the same register.
