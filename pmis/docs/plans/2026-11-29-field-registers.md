# Offline register entry in Field mode

Status (checked against main 2026-12-09): 7 of 7 points executed, 0 open.

Migration 1502 (db/sql/1502_field_registers.sql, byte-identical mirror), contract 0.15.1502. Additive. No table, no endpoint, no permission change.

- **Checked first**: Field mode (0411) already queues snag photos and fixes, and #599 adds offline forms (`form_submit`). This adds one more action kind, `register_entry`, to the same queue, sync rules and wipe-on-sign-out.
- **New**: `ui.features` section `field_registers` {keys} (Settings > Screens > Field mode; up to 20 registers, default none), `lib/fieldRegisters.ts` (which fields and registers can be filled offline), `components/FieldRegistersPanel.tsx` (pick, fill, queue, change a not yet submitted entry).
- **Offline fields**: text, number, date, yes/no and lists with options. A register with a required field of another type (people, parties, files) is shown in Settings as online only and is not offered in Field mode.
- **Sync**: a new entry is a POST with the action id as Idempotency-Key; a change is a PATCH with the version it was read at. 412 (someone changed the record) gives needs attention with the server's words and never overwrites; 403, 404, 409, 413 and 422 follow the existing refusal rules.
- **Tests**: `FieldRegisters.test.tsx`, browser e2e `e2e/field-registers.spec.ts` (EN/AR), API `ui-features.test.ts` (seed).
- **Not built here**: attachments and signatures on register entries, submit/approve offline (stay online).

## Done (verified 2026-12-09)

- 1502_field_registers + byte-identical mirror db/sql/1502
- lib/fieldRegisters.ts
- components/FieldRegistersPanel.tsx
- pages/FieldRegisters.test.tsx
- e2e field-registers.spec.ts
- shared row keys lib/rowNav.ts
