# AH-55: rename a record (change its record code) as an explicit action

Date: 2026-12-05. Owner: the implementation developer. Master row: AH-55 (جاري → تم on merge).

## Problem

A record code is an editable field, so a code could change through the generic edit — but there was
no named rename action: no duplicate check outside the Quality register, no explicit audit entry, and
no button for it. The history audit (AH-55) called this partially built.

## Decision (rule 3)

Build the rename as one explicit, audited action, following the existing record actions (void, lock):
a database function decides and audits; the API requires step-up; the drawer shows a Rename button.
Links need no stored update — the Related panel reads the code live — so nothing is synced.

The stored `linked_record_code` column is a dead column on `quality_inspections`, never read by any
code, and U-18 (#2140) drops that table entirely. Decision: leave it; it dies with U-18. No sync is
added for a dead column on a dying table, and no separate column drop is made (redundant with U-18).

## Build

- Migration 8003 (`reg_rename_record` + grants; mirror `db/sql/8003_record_rename.sql`, byte-identical).
- API: `renameSchema` + `RegistersService.rename` + `POST /registers/{key}/records/{id}/rename` +
  `rename` in `allowed_actions` (entry + edit grant; hidden on locked records for non-admins).
- Web: `RecordOp` gains `rename`; the record drawer gains the Rename button and dialog; EN/AR strings.
- Tests: `registers.test.ts` (rename, audit, Related panel, duplicate/same/reason/step-up/approved).
- Docs: spec `docs/plans/specs/ah55-record-rename.md`, changelog fragment
  `docs/changelog-fragments/2026-12-05-record-rename.md`, openapi changelog entry 0.15.8003,
  HANDOVER bullet.

## Out of scope

- Renaming an approved record in place (it is corrected by a new version, as with any edit).
- A rename on a register without a `record_code` field (refused; only Quality defines one today).
- Any change to `linked_record_code` (see the decision above).
