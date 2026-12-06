# U-22: documents (company documents, snag photos, generated forms) onto document slots

Source: unification proposal U-22 (unification-opportunities-2026-12-02). This is the spec and plan (step 0). No code and no migration in this PR: the build needs a schema change that is held for the owner's yes.

## What is shared today (read on main, 2026-12-03)
- Storage of the bytes: one door. `StorageService` (`apps/api/src/documents/storage.service.ts`) writes every object with its envelope in `stored_object_meta` (047): wrapped key, nonce, tag, `plain_sha256`, `scan_status` (clean, pending_rescan, infected). So encryption, hash and scan state are already common to task documents, record documents, snag photos and company documents, whichever table points at the `storage_key`.
- Slots: `document_slots` (task or register record owner, `document_slots_one_owner`, Q131 in 046) with `document_files`, a status (`DocStatus`), approval, withdraw, versions through `document_type_versions`, and a placement (`document_type_placements`: task, qc, register with optional record_type).

## What differs
| Kind | Table | Owner | Own status and rules |
|---|---|---|---|
| Company document | `company_documents` (744) | a company (`external_parties`) | `expires_on`, `is_active`, `rev`; the file columns sit on the row |
| Snag photo | `snag_photos` (046) | a snag | withdraw and reject columns, EXIF and GPS, geofence result, before-raised check, blocking-photo minimum counted in SQL |
| Generated form | `library_generated_docs` (150) | a task | `generated` or `voided`, html and data on the row, number from `doc_sequences` |

## Layer
Each kind becomes slots with a placement, so upload, versions, withdraw, download and audit are the same code:
1. Company documents: a slot owned by a company. `document_slots` gets a third owner (`party_id`) beside task and register record, `document_slots_one_owner` widened to "at most one", and a placement kind `party` that points at `company_document_types` codes. Expiry stays a field of the slot's current file.
2. Snag photos: a slot per snag and shot type; the photo rules (EXIF date, GPS, geofence, before-raised) stay as checks on the file; the blocking-photo minimum then counts slot files for every kind.
3. Generated forms: the generator stays; its output is stored as a slot file of the task slot it already names (`doc_type_id`, `task_id` are columns of the row), keeping its number and void state as file state.
4. The media gallery reads slots only.

## Needs the owner's yes before any code
- `document_slots.party_id` (new column) and the widened owner check; the `party` placement kind. A new owner kind on the table that holds approvals.
- Moving the rows of `company_documents` and `snag_photos` into slots is a data migration with a rollback plan (copy first, read from slots behind a switch, drop only after a release).
No permission or RLS rule changes in this plan: slot access keeps its present rights; the company document rights (Settings > Companies) are mapped onto the same checks, not widened.

## Order
1. This spec (done here).
2. Company documents (smallest owner, no photo rules): owner column, placement, copy, read switch.
3. Generated forms into their task slot.
4. Snag photos last (most rules).
5. Media gallery switch; drop the old tables after a release.

## Not changed by this PR
Everything. It adds this file, a changelog fragment and one HANDOVER line.

## Build status of the later steps (read 2026-12-03)
Steps 2 and 3 (company documents, generated forms; migrations 4034 and 4035) and steps 4 and 5 (snag photos, media gallery; migrations 4480 and 4481) are built on their own branches (`feat/u22-company-document-slots`, `feat/u22-snag-photos-slots`), each behind a read switch. This file stays the spec of step 1; it changes no code. U-17 step 7 (migration 4840) leaves snag photos in `snag_photos` and reads them through a view: it does not conflict with step 4, which maps the same photos to slots.
