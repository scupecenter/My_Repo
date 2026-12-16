# Deliverables acceptance document slot (LS-1 item 8)

## Covered
- A Deliverable record's Documents tab gains the named slot "Acceptance document" / «مستند القبول»: one seeded, published Document Library type `DLV_ACCEPTANCE` (scanned_document; pdf/jpg/jpeg/png, 20 MB) with a register placement on `deliverables` (the 075/0076 seed pattern). The slot machinery (037/046/055) offers it, as `missing` until a file is uploaded there, to a record whose slot set is first built after this migration: a new record at its first entry. A record that already has a document_record_snapshots row stays pinned to its existing set when edited, reopened or given another entry version - its snapshot predates the type's published_at (the snapshot time, not the effective_from date) and the version is apply_to 'new_only', so the sync filter never adds the slot. A record without a snapshot yet can receive the slot on its first eligible sync, and a permitted editor can always add the optional type to an older entry by hand through the existing manual-add door (055 doc_add_record_slot). Nothing is backfilled in bulk and no record is reopened. The existing upload door keeps its own checks (entry state, module edit, region, eligible actor).

## Excluded
- Optional by design: `is_mandatory` false, so `doc_record_missing_core` never lists it and the submit gate keeps requiring only `deliverable_file`. No second document requirement, no rule change. `acceptance_ref` stays required text (the approved text exemptions cover payment_ref and change_ticket_id only; demoting acceptance_ref is a separate decision). `new_only` publication: existing records are not backfilled by inference. The task/gate pickers of the same audit item are already on main (SiteTaskField/SiteGateField, RegisterDrawer.tsx:487-490, since #360). The acceptance test record link (`acceptance_record_id` -> acceptance_tests) is #1766 (migration 1772), untouched. No new endpoint, grant, role or ACL change; no deployment.

## Connections checked
- No suitable type or placement existed (only 1087's register_links acceptance_record_id; the deliverables test plants its own type). Sync trigger: doc_record_opened AFTER INSERT on entry records; submit gate doc_record_submit_gate lists mandatory slots only. 075 seeded lib_managed register types the same way (ADV_PROOF / ADV_RECEIPT on financial_advances).

## Docs
- Changelog fragment `2026-12-10-deliverables-acceptance-document.md`; contract bullet 0.15.9787. No HANDOVER row (standing rule).

## Rollout
- Migration 9787 with its byte-identical db/sql mirror, additive, guarded (register must exist, type code must be free) and idempotent. Not run locally; CI is the first run.
