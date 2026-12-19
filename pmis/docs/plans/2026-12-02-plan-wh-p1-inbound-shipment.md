# Plan: warehouse inbound chain P1
1. Migration 3240: setting, register fields, rule trigger (format, receipt only, parent rules, derived status), state, save and report functions.
2. API: warehouse-inbound service and controller. Contract 0.15.3240.
3. Web: Settings > Columns > Warehouse card (switch, required fields, report). EN and AR. Mock handlers.
4. Tests: wh-inbound.test.ts (defaults, fields, helper, writer validation, grants), WhInbound.test.tsx.
5. P2 (migration 3250, stacked on this branch): pallets and packs, serial box number, shipment view with roll-up.
Checked in CI: API tests on PostgreSQL 16, mirrors, contract lint, web tests.
