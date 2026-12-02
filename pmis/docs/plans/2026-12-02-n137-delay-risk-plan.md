# N-137 plan (steps, one PR)

Spec: docs/specs/n137-delay-risk.md. Migration numbers: 2790-2829, mirrored byte-identical in db/sql and prisma.

1. Migration 2790: setting, catalogue, reader, guarded writer. Tests: defaults, validation, If-Match, audit, off by default.
2. In migration 2790: `site_delay_risk_all()` (read only, region row security applies). Tests per rule, caps, bands, off switch returns nothing.
3. API: delay-risk module (settings, list, one site), contract, schema.d.ts, mock handlers.
4. Web: Settings card, Risk column in the Site lists, site page breakdown, dashboard widgets, EN/AR.
5. Migration 2791: alert rule kind `site_delay_risk` (the existing daily job fires it).
6. Docs: customer page, HANDOVER row, Arabic changelog fragment, relations map.
