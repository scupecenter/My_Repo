# Plan: G-16 stock follows handover (3640)

1. Migration 3640 (db/sql plus prisma mirror, byte identical): setting, reader, writer, grants.
2. API: handover-close service and controller in warehouse, registered in app.module.ts. Contract 0.15.3640, schema.d.ts regenerated.
3. Web: Settings card, site card, EN + AR, realApi list.
4. Tests: API DB test (test/handover-close.test.ts), web settings test. CI is the gate.
5. Docs: spec, ops note, Arabic changelog fragment, HANDOVER row.
