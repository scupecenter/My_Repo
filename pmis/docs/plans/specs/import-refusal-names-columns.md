# Import refusal names the changed columns and offers the template (G3)

No migration, no table, no grant, no permission change. API detail text and one button.

Problem: a file refused because its header row changed (`checksum_mismatch`) said only "the header row of the file was changed", so the person could not tell which column, and had to find the template again. An outdated version (`outdated_version`) already names the typed columns that changed and already shows the download button.

Change:
- The detail of `checksum_mismatch` lists the columns that differ: column number, what the file reads, what the template has (at most 6, each text cut to 40 characters, then "and N more"), and says when extra columns were added after the last one. The same list is in the System Log row context (`changed_columns`).
- The upload dialog shows the existing "download the current template" button for `checksum_mismatch` as well (same button and handler as for `outdated_version`).

- The same detail (column number, what the file reads, what the template has, at most 6, cut to 40 characters, then "and N more") is given by the four other imports that check the header row against the issued columns: holidays (`calendar.service.ts`), company onboarding (`company-onboarding.service.ts`), daily plan (`daily-plan.service.ts`) and list catalogues (`list-catalogues.service.ts`), through the pure helper `templates/header-diff.ts`. Each of these sites has the issued columns and the file's header cells in scope. They do not check for extra columns after the last one, so that note is only in the Data upload, and they do not add `changed_columns` to the System Log row.

Reuses: the refusal path and reason codes (0037), the dialog button of `outdated_version`. Reason code, status 422 and logging are unchanged.

Tests: `templates-import.test.ts` (the detail names column 2), `templatesStreams.test.tsx` (the button after a tampered header), `header-diff-unit.test.ts` (the helper, no database), `settings-screens-api.test.ts` (the holidays import names the changed column).
