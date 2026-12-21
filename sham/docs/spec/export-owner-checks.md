# Export jobs and blank forms: explicit owner and permission checks

Status: historical record. Its dated snapshot line was re-checked for the artifacts it names against main on 2026-12-18 and archived verbatim in [status-snapshots-2026-12-18.md](../archive/status-snapshots-2026-12-18.md); read the code and `sham/HANDOVER.md` for current behavior.

Owner-approved security change, 2026-11-30. A second layer in code over row-level security (RLS). No role or permission is changed, and the RLS policies are not touched.

## Spec
- `GET /jobs/:id` and `GET /exports/zip/:id/download` return the job or the zip only to the person who started the job (`document_export_jobs.requested_by`) or to an administrator. Anyone else gets the same 404 as for a missing job, so the existence of a job is not revealed.
- `GET /document-library/:id/blank-form` and the blank-form branch of `GET /files/:id/download` need the `download_documents` right on the Documents screen in at least one region. Without it the answer is 403 `module_forbidden`, checked before the id is looked up.
- The existing 404, 409 and 410 answers, the audit rows and the zip content are unchanged.

## Places covered
`zip.service.ts` (`job`, `download`), `documents.controller.ts` (blank form, job route), `documents.service.ts` (blank form branch).

## Places left out
Other export kinds keep their own checks. No role, grant, setting or migration changes.

## Tests
`documents-zip.test.ts` (a second person with the download right gets 404 on the job and on the zip), `document-library.test.ts` (no download right gives 403 on the blank form).
