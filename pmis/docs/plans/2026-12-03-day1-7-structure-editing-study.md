# Register structure editing, in the system and through the template (DAY1-7 study)

Status: study for review. No code, no migration, no contract change.

## The ask (master-list row DAY1-7)
Edit the structure of a register two ways:
1. **In the system**: Settings > Registers > Columns, or a gear on the register screen itself.
2. **Through the template**: a "Structure" sheet inside the register template file; re-uploading the file does
   not change the register at once but becomes a structure-change request, reviewed and approved before a new
   version of the template follows.

The row asks for a full study first (feasibility, safe design, decisions), then build after review.

## Finding: the ask is already built
The two ways, the review gate and the new-version rule are on `main` today, built as the data-entry proposals
S1 to S9 (migrations 0560, 0562, 0640; contract 0.15.401, 0.15.403, 0.15.520). What follows verifies each part
of the ask against the code, so the review can close the row or pick from the residual items at the end.

| The ask | Where it lives today |
| --- | --- |
| In-system editing in Settings > Registers > Columns | `registers/register-columns.controller.ts` (fields, order, sections, defaults, impact of a change), web `settings/RegisterColumns.tsx`; the column doors of migration 0094/0095 apply every change with rights, reason and audit |
| A gear on the register screen | `pages/Register.tsx` column menu: "col-settings" and manage entries link to `/admin/settings/registers/columns?register=<key>` and to its structure tab |
| A "Structure" sheet inside the template | `templates/structure-sheet.ts` (`writeStructureSheet`): one row per column, written from the same source as the Columns screen (`reg_fields_admin_json`), with an in-sheet note of what the sheet cannot do; added to the download for who holds `fields.edit` (`templates.service.ts` build) |
| Re-upload becomes a structure-change request, nothing written at once | `POST /structure-proposals/upload` (multipart file + reason): `readStructureSheet` turns the rows into a proposal; the register is untouched; the data upload ignores the Structure sheet by design |
| Reviewed before it applies | `GET /structure-proposals`, `GET /structure-proposals/{id}`, `GET /structure-proposals/{id}/differences` (.xlsx of the changes), web `settings/StructureByTemplate.tsx` and the Data hub "template changes" widget |
| Approved before a new version | `POST /structure-proposals/{id}/decision`: approve = System Admin with step-up, applied through the column doors of 0095 in one transaction and a new template version follows; reject needs a note. A blocked item (system column, values that do not convert, unknown section or list) disables the approval; a type change or a hidden column needs a second System Admin (the policy chooses "risky only" or "always") |
| Rules in one place | `GET/PUT /settings/structure-policy` (setting `registers.structure_change`, migration 0562): who proposes, who approves, the second person, the most items per proposal (1-500, over is 422 `too_many`), the notices |
| Undo | `POST /structure-proposals/{id}/revert`: an undo is a proposal of its own, reviewed the same way |
| Column aliases | `import_aliases` (migration 0640): read and written with the column, travel in the Structure sheet and the proposals; the data upload accepts a header equal to the label or an alias |

## Safe design notes (why the existing design is the safe one)
- One description of a structure: the sheet is written from `reg_fields_admin_json`, the same source as the
  Columns screen, so the two ways cannot drift.
- Excel never writes the register: every change, from the screen or the sheet, goes through the same column
  doors (0094/0095) with the same rights, reasons, audit and two-person rule; the proposal is only a staging
  form with a review.
- Type safety: a type change is accepted only when every stored value converts; a column with values cannot be
  deleted, only hidden (Active = No), and can be shown again.
- The sheet says its own limits (S8): it cannot create or delete a register, the computed Master columns,
  workflow stages, rights or roles.

## Residual items (not gaps of the ask; candidates if the review wants more)
1. **A pointer on the data upload.** The data upload ignores the Structure sheet by design; a person who edits
   it and sends the file to the data door gets no proposal and no hint. A one-line warning ("the file carries a
   Structure sheet; structure changes go to Settings > Data > Edit through templates") would close that
   surprise. Small, additive, no permission change.
2. **The proposal notices are silent by default.** The kinds `structure_proposal` and `structure_decision` are
   in the mail catalogue but are never mailed until an admin lists them (by design, 0562). If the review wants
   the approvers mailed on a new proposal, that is a Settings change, not a build.
3. **Master-list bookkeeping.** The row reads "not started" while the build is on `main`; the row should be
   marked built (this study is the evidence).

## Decisions for the review
1. Close DAY1-7 as implemented (recommended; the table above is the verification), or name a part of the ask
   this study read too narrowly.
2. Take residual item 1 (the data-upload pointer) as a small follow-up, or leave the doors fully separate.
3. Leave the proposal notices unsent (today) or ask an admin to list the two kinds in the mail catalogue.

## If the review still wants a build
Any change stays additive and goes through the existing doors (`admin_structure_proposal_*`, the column doors
of 0094/0095, the policy setting); no new table is needed for the residual items above. Item 1 touches only the
upload reader and the i18n files; items 2 and 3 need no code.
