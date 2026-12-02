# N-137 plan (steps, one PR)

Spec: docs/plans/specs/n137-delay-risk.md. Migration numbers: 2790-2829, mirrored byte-identical in db/sql and prisma.

1. Migration 2790: setting, catalogue, reader, guarded writer. Tests: defaults, validation, If-Match, audit, off by default.
2. Migration 2791: `site_delay_risk_all()` and `site_delay_risk(uuid)` (read only, region RLS applies). Tests per rule, caps, bands, off switch returns nothing.
3. API: delay-risk module (settings, list, one site), contract, schema.d.ts, mock handlers.
4. Web: Settings card, Risk column in the Site lists, site page breakdown, dashboard widgets, EN/AR.
5. Migration 2792 and job: alert rule kind `site_delay_risk`.
6. Docs: customer page, HANDOVER row, Arabic changelog fragment, relations map.
