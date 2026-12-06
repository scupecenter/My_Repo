# Referrals register (migration 8111)

Governed register `referrals` (EN/AR labels), two approval levels, site-scoped, several records per site. Template `TPL-REFERRALS`.

- Lists (status, referred-to party, priority) are editable in Settings > Dropdown lists (the party list allows a free-text "other"); declared links (contractor, quality record) are in Settings > Register links (enforcement off until the orphan check).
- Permissions: the Matrix row is empty in the seed; no grant is seeded and no permission is widened. Audit, region scope and approval come from the register engine; the generic registers API and OpenAPI surface cover this register, so no new endpoint is added.
- Response-time alerting: the expiry radar is seeded on `response_due_date` with lead days [14, 7, 3, 1] (editable in settings).
- External activation is off by default: no external channel, webhook or notification destination is created by this migration.
- Data reset: one part (`referrals`) in `data_reset_parts()`.
