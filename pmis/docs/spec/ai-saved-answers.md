# AI saved answers (BUILD-AI-01 lane E, contract 0.15.9589, migration 9589)

Status: built in this PR. Off unless the AI mode is `read_write` (the existing AI write mode, off by default) and the caller holds the `ai` view right.

## What it is
A person who asked the AI a question can keep the answer as a report: title, question, answer text and the records it cited. The report is theirs. It is written as them, listed and read only by them, and can be exported as a file. Every save, export and delete is an audit row.

## Doors
- `POST /ai/answers` saves. Each cited record is read again through the AI record reader as the caller; a record they cannot read (or that does not exist) refuses the save with 422, so a report never cites what its owner could not read.
- `GET /ai/answers` lists the caller's own, newest first. `GET /ai/answers/{id}` reads one. `DELETE /ai/answers/{id}` removes one. Another person's id answers 404, the same as an unknown id.
- `GET /ai/answers/{id}/export?format=md|csv` hands the report out as a file (Markdown by default; CSV has one row per cited record and prefixes cells that start with `=`, `+`, `-` or `@` with an apostrophe). A file export: the `disable_export` lock key applies. One audit row per export.

## Rules
- **Gate.** The ai view right and the mode `read_write`, checked inside the database door (`ai_answer_gate`). Mode `read` or `off` refuses with 403. No new permission key, role or setting.
- **Written as the user.** The row owner is the signed-in actor; the audit rows (`ai_answer_save`, `ai_answer_export`, `ai_answer_delete`) carry who, what and the cited records. No service identity, no bypass of an existing door.
- **Definer-only table.** `ai_saved_answers` has row security on and forced, no app-role privilege (REVOKE ALL from `sham_app` and `pmis_app`), and the four doors are the only way in.
- **Data reset: KEEP**, like `ai_calls`. A reset of project data does not delete a report a person chose to keep.
- **Report Center.** The saved answers are the AI source for the Report Center list; the Report Center stack is not on main, so this PR does not touch it. Saving and exporting work on their own.

## Web
The "Ask about this record" answer shows a "Save as report" button in mode `read_write`; after a save the Markdown and CSV download links appear.

## Tests
`apps/api/test/ai-answers.test.ts` (save as the caller, owner only, audit rows, refusals for the ai right, the mode and an unreadable cited record, exports, delete, no app privilege on the table) and `apps/web/src/components/AskAboutRecord.test.tsx`.
