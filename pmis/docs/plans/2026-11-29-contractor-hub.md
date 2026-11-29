# Contractor hub

- Hub definition: `CONTRACTOR_HUB_DEFINITION` on the shared hub shell (`HubWidget`, #1032).
- Data: contractor performance report, company compliance, related records endpoint (`/entities/{kind}/{id}/related`).
- Settings: ui.features section `contractor_hub` (migration 1768): `widgets` booleans, `keys` register arrays.
- Mounted in `CompanyRecords` at `/companies/:id`; the company page tabs reuse the same component when they land.
- Tests: contractorHub.test.tsx, Playwright contractor-hub.spec.ts.
