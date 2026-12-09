# Plan: G-13 warranty start on PAC (3610)

1. Migration 3610 (db/sql plus prisma mirror, byte identical): setting, reader, strip function, writer, grants.
2. API: warranty-pac service and controller in dashboard, registered in app.module.ts; strip gets `warranty_pac`. Contract 0.15.3610, schema.d.ts regenerated.
3. Web: Settings card, site card, strip chip, EN + AR, realApi list.
4. Tests: API DB test (test/warranty-pac.test.ts), web settings test. CI is the gate.
5. Docs: spec, ops note, Arabic changelog fragment, HANDOVER row.
