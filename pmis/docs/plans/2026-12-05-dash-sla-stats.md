# Plan: SLA statistics card (DB-10, G-D11)

1. API: `GET /dashboard/sla`, grouped SQL over task_instances per step, contractor, region; dashboard view, contractors view for the contractor block; read only.
2. Catalogue: migration 7216 adds card `slastats`, off by default.
3. Web: `SlaCard` with three blocks and colours; EN and AR keys.
4. Tests: web card test, route parity, API test (CI).
5. Docs: card registry spec, kpis G-D11, HANDOVER row, changelog fragment.
