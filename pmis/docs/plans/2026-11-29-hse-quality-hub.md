# HSE and quality hub

- Hub definition: `HSE_HUB_DEFINITION` on the shared hub shell (`HubWidget`, `HSE_HUB_IDS`), next to the contractor hub.
- Data: contractor performance report (quality, snags), related records endpoint (`/entities/{kind}/{id}/related`).
- Settings: ui.features section `hse_hub` (migration 1769): `widgets`, `keys`, `fail_warn_pct`.
- Mounted in `CompanyRecords` below the contractor hub.
- Tests: hseHub.test.tsx, Playwright hse-hub.spec.ts.
