# Plan: warehouse landed cost (3580)

1. Migration 3580 (db/sql plus prisma mirror, byte identical): setting, table, columns, compute, writers, view, grants.
2. API: wh-landed.service.ts and wh-landed.controller.ts in warehouse-inbound, registered in app.module.ts. Contract 0.15.3580 and regenerated schema.d.ts.
3. Web: api/whLanded.ts, Settings card and shipment costs panel, EN + AR strings, realApi list.
4. Tests: API DB test (test/wh-landed.test.ts), web settings test. CI is the gate; no database was available locally.
5. Docs: spec, ops note, Arabic changelog fragment, HANDOVER row.
