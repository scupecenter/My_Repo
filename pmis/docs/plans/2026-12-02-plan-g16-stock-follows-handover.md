# Plan: G-16 stock follows handover (8064)

1. Migration 8064 (db/sql plus prisma mirror, byte identical): setting, reader, writer, grants.
2. API: handover-close service and controller in warehouse, registered in app.module.ts. Contract 0.15.8064, schema.d.ts regenerated.
3. Web: Settings card, site card, EN + AR, realApi list.
4. Tests: API DB test (test/handover-close.test.ts), web settings test. CI is the gate.
5. Docs: spec, ops note, Arabic changelog fragment, HANDOVER row.
