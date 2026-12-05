# C3-06 Settings screens: QC snag severities and Documents and QC

Status: built in this PR (web only; APIs are contract 0.12.4). Source: deep review area 3, C3-06 (verdict: execute).

## Requirement
Two APIs and their web hooks were built with no screen: `GET/PUT /snag-severities` and `GET/PUT /settings/documents-qc`. `Lists.tsx` already tells the user severities "are changed in Settings, QC snag severities".

## Decisions
- Settings gets two sections (admin only, as the save is): Documents > "Documents and QC" (`qc`) and Registers > "QC snag severities" (`snag-severities`, next to Lists). Each has its own save with reason, If-Match and the audit row of the API. Search and "where used" text are registered for both.
- QC snag severities: the table of the catalogue (code, English and Arabic name, blocks, active, order up and down), add a severity (code A-Z, 0-9, underscore, 2 to 31 characters, not a duplicate; at most 30), no remove (deactivate), at least one stays active. The server rules are the API's and are shown on a refusal.
- Documents and QC: "a new version of an approved record keeps the approval of its unchanged document slots" (default off, Q229), the EXIF tolerance of a fix photo in hours 0 to 168 (default 24, Q232), and the virus-scan mode read-only (set on the server).
- No new permission, role, endpoint, migration or default change. Excluded: editing the scan mode (a server setting by design).

## Verification
`QcSettings.test.tsx` (both screens: values, validation, save with reason, add, deactivate, order); settings index, search, mode, redirects and unsaved-guard coverage tests pass. Rollout: web only; revert the PR to undo.
