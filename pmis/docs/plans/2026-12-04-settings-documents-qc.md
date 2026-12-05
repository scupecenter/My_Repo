# SET-DEEP-8: Photo and QC rules in Settings

Web only. The backend exists: migration 0056 (setting `qc.exif_tolerance_hours`, default 24, 0 to 168; `EXIF_TOLERANCE_HOURS_DEFAULT` in `snags.service.ts`; GET/PUT `/settings/documents-qc`, door `document_types` edit, reason, If-Match, audit). Until now no Settings screen used the endpoint.

## What
- New section `qc` in the Documents tab (`pages/settings/DocumentsQcSettings.tsx`, route `/admin/settings/documents/qc`): the EXIF tolerance in hours and the `new_version_inherit` switch, saved with a reason through the existing hook `useSaveDocumentsQcSettings`. Client check 0 to 168; the server stays the authority.
- Editing shown to System Admins and holders of `document_types` edit; others see it read only.
- No migration, contract change, table, RLS, role, permission key or grant.

## Tests
`pages/documentsQcSettings.test.tsx` (default 24, refuses 200, saves 48 with a reason). Existing settings and i18n tests stay green.
