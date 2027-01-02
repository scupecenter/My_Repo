## F12: Quality re-inspection and bulk decisions

### Added
- `POST /registers/quality/records/{record_id}/reinspect` (contract 0.15.9544, no migration): for an approved QC or ITP inspection record whose result is Fail or Rejected, a new record is created with the same type, site and party, copying the stage, activity, point type, description, severity and team, with result Pending and `linked_record` pointing to the failed record (record number `<original>-R<n>`). A new record for an approved, failed QC or ITP inspection, linked to it.
- Creation goes through the usual creation door (`reg_save_record`), so all permissions, region, field rules and the L1/L2 path of any new record apply; the failed record does not change (neither status, owner nor date). One open re-inspection per record: a second request while the first is still Pending returns 409.
- `allowed_actions` adds `reinspect`, and the record drawer has a "Re-inspect" button.
- The bulk-actions bar in the registers: "Submit selected", "Approve selected" and "Return selected" (with a note). Each record goes through its usual door one by one, so its level, self-approval prevention and step-up apply, and rejected records are listed by name. Bulk submit, approve and return call the existing per-record doors one by one.

### Decisions
- Inspection templates are covered by the existing personal register templates (0741) and the shared template gallery in pull request #3335, so they are not rebuilt here. Two-level sorting is outside this pull request.
- No migration, no new table, no new permission and no widening of access.
