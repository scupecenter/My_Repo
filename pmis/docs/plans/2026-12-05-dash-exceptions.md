# Plan: Exceptions and Alerts card (DB-05, PX-06)

1. API: `GET /dashboard/exceptions`, region scoped SQL per indicator, dashboard view required, read only.
2. Catalogue: migration 7215 adds card code `exceptions`, off by default.
3. Web: `ExceptionsCard` with Area, Indicator, Base, Count, %, link per row; EN and AR keys.
4. Tests: web card test, route parity, API test (CI).
5. Docs: card registry spec, kpis PX-06, HANDOVER row, changelog fragment.
