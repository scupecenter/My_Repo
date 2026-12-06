# Corrective Work Orders register (migration 8102)

Governed register `corrective_work_orders` (EN/AR labels), two approval levels, site-scoped, several records per site. Template `TPL-CORRECTIVE-WORK-ORDERS`.

- Lists are editable in Settings > Dropdown lists; declared links are in Settings > Register links (enforcement off until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded and no permission is widened. Audit, region scope and approval come from the register engine; the generic registers API and OpenAPI surface cover this register, so no new endpoint is added.
- Expiry/SLA alerting: the expiry radar is seeded on `sla_due_date` with lead days [7, 3, 1, 0] (editable in settings).
- External activation is off by default: no external channel, webhook or notification destination is created by this migration.
- Data reset: one part (`corrective_work_orders`) in `data_reset_parts()`.
