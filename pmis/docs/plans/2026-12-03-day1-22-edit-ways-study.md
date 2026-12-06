# Editable data: two edit ways, with accept options on the upload (DAY1-22 study)

Status: study for review. No code, no migration, no contract change.

## The ask (master-list row DAY1-22)
Editable data gets two edit ways:
1. **In the system**: edit the data directly in the screens.
2. **Through the Excel template**: download the template **filled** (the current data) or **empty**, edit it in
   Excel and upload it back - with **accept options on the upload** that decide what happens to rows that do not
   pass cleanly.

The row asks for the two ways and the accept options to be there for the editable data of the system.

## Finding: the ask is already built
Both ways and the accept options are on `main` today, built as the generated-templates stack (the system is the
source of every template), the import batches with their review and decision doors, and the import settings of
migrations 0432 and 0492. What follows verifies each part of the ask against the code, so the review can close
the row or pick from the residual items at the end.

| The ask | Where it lives today |
| --- | --- |
| Edit in the system | The inline edit panel of the standard table (`components/StandardTable.tsx`, a panel opened in place under the row), the cell edit of the Sites list grid (`pages/Sites.tsx` `onCellEdit`), and every register's own edit form; approval-required fields go through Change Control, every edit through the record doors with rights, reason and audit |
| Download the template empty | `GET /templates/{templateId}/download` with no prefill (`templates.service.ts` `download`, `prefill: false`; for example `downloadNewSites` builds an empty file on the current template version) |
| Download the template filled | The same endpoint prefilled from a task, named sites, or the screen's own filters: `filters` goes through the list service, so the visibility, the F3 filter tree and the field rules of the pre-filled rows are the list's own |
| Upload back, never a direct write | `POST /import-batches` stages the filled file, the reviewer sees the diff, the rows enter the normal L1/L2 flow; the error report (migration 0365) hands the refused rows back as an .xlsx the sender corrects and sends again |
| Accept option: incomplete data | `imports.upload_policy`: `enforce` (default, no behaviour change) or `accept_incomplete` (migration 0492), in Settings > Data > Imports; changed only through `admin_set_imports_upload_policy` with a reason, If-Match and the audit row `imports_upload_policy_update`; read when a Master import run is applied |
| Accept option: a record twice in one file | `imports.duplicate_rows`: `first` (the first row wins, as before) or `last` (migration 0432), in Settings > Data > Imports |
| Accept decisions per row and per batch | `POST /import-batches/{id}/decisions`: `approve`/`reject` named rows (with a note), `reject` the whole batch (a note is required), `admin_approve` the whole batch as is (a reason is required), or `discard` a still-staging upload (0083, the uploader only) |

## Safe design notes (why the existing design is the safe one)
- One source per template: every template is generated from the register definitions (`tpl_sync_all`), so a
  template cannot drift from the structure; after a structure change an old template version is refused and the
  message links to the new version.
- Excel never writes the register: every uploaded row passes the staging, the review and the same record doors
  as an in-system edit - same rights, same reasons, same audit, same two-person rule where it applies.
- A filled download respects the caller: the prefill runs through the list service, so region visibility and
  field rules are exactly what the person sees on the screen.
- The accept options are settings, not one-off code: both live in Settings > Data > Imports and change only
  with a reason and an audit row; the defaults (`enforce`, `first`) keep the previous behaviour.

## Residual items the review can pick from (none are gaps of the ask)
1. `imports.upload_policy` is read only when a Master import run is applied (per migration 0492's own text);
   the register (tag-template) batches keep the enforce behaviour. If the row wants accept-incomplete on every
   upload, that is a small, well-bounded follow-up.
2. The master-list row reads approved/not started while the build is on main.

## Decisions the study leaves to the review
Close the row as implemented (recommended), or name a part read too narrowly; take residual item 1 as a small
follow-up or not.

## For the final README, HANDOVER and relations-map refresh
HANDOVER line added ("study only, no code"); no contract history line (no endpoint or field change).

## Rollout
Nothing to ship: doc only.
