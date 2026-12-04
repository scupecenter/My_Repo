# Spec and plan: upload policy in Settings

Status: spec and plan only. No code in this PR. Owner request relayed by main on 2026-12-04.

## What the owner asked
A setting in Settings with three choices for uploads, audited, default "enforce workflow sequence":
1. Accept as is.
2. Enforce the workflow sequence.
3. Ask an authorized uploader.

## Meaning (stated so the build matches; confirm the wording of 3 with the owner)
A document upload is out of sequence when its task is not yet open for it: the earlier task in the workflow has no final approval yet, or the stage is locked, or the site has not reached the gate the document belongs to.
- **Accept as is:** the upload is stored and attached, in or out of sequence. A flag "uploaded out of sequence" is kept on the document row and shown in the task and the Documents tab.
- **Enforce workflow sequence (default):** an out-of-sequence upload is refused with a clear reason that names the task it waits for. In-sequence uploads work as today.
- **Ask an authorized uploader:** an out-of-sequence upload is held as a request (file kept, not attached). The people who already hold the upload grant for that task get a notification and can accept it (it attaches, with the flag) or reject it with a note. The requester sees the state.

## Decisions (safest and most complete, nothing dropped)
1. Default is "enforce workflow sequence", for new installs and when no value is saved. Existing behaviour on main is "accept as is", so the migration seeds the saved value as the default but writes an audit row naming the change from the old behaviour, and the release note says so.
2. Scope: one global value, plus an optional override per document type in the Document Library (empty = follow the global one). This keeps the "nothing dropped" rule for types that need a stricter or looser rule.
3. Every change of the value (global or per type) is audited with before and after, who, when and a required reason, like other Settings saves (`config_changes`).
4. No new role, no new permission key, no widening of table access. "Authorized uploader" means the people who already hold the existing upload right for that task through the responsibility matrix and the permission grid. This needs the owner's confirmation before build: roles and permission keys are outside the standing coding-decision rule.
5. Admin overrides stay (owner answer 2026-11-04): a System Admin can still accept a document without it being in sequence; it is audited.
6. The refused or held upload never loses the file the user chose: for "ask", the file is stored in the document store as pending; for "enforce", nothing is stored and the user sees the reason before the transfer where possible.
7. Mobile and bulk uploads follow the same rule per file. A bulk upload reports each refused or held file by name.

## Plan
1. Contract: add `upload_policy` to the settings read and write; add `documents.sequence_state` (`in_sequence | out_of_sequence_accepted | held | rejected`) to the document row. Bump the contract.
2. DB: `db/sql` and the Prisma migration stay byte-identical. New table `document_upload_requests` (document, task, requester, state, decided_by, decided_at, note). New tables need a data-reset decision: it is added to the reset plan as a transient table (cleared on reset). Seed `upload_policy = enforce`. Function grants: EXECUTE on the new functions, per the standing rule.
3. API: `DocumentsService` checks the policy before attaching; one helper `isInSequence(task)` reuses the existing task-open rules (no second definition of "open"). Endpoints to accept and reject a held upload.
4. Web: Settings, Documents, Upload policy (the three choices, the per-type override, the reason field); a "held uploads" list for authorized uploaders; the flag chip on documents. EN and AR strings.
5. Tests: each mode in and out of sequence; per-type override beats global; held upload accepted and rejected; audit rows; bulk upload; admin override; grants (only holders can decide).
6. Docs: customer doc, Arabic changelog fragment, HANDOVER row.

## Open points to confirm with the owner
- The exact meaning of "workflow sequence" above (previous task approved, stage unlocked, gate reached).
- That "authorized uploader" is the existing upload right and not a new group.
