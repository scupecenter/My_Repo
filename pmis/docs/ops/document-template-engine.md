# Unified Document & Template Engine (item 05, migration 12703)

One lifecycle for every register, in front of the existing doors. Nothing was
removed or renamed: `templates`, `import-batches`, `master-import`,
`template-mapping`, `engines`, `exports`, `pmo/exports` and
`exports/schedules` keep their routes, permissions and behaviour. The unified
engine (`/document-engine`, screen Data hub > Document & template engine) adds
the single job record, audit trail, complete settings, mapping/cleanup wizard
preview and scheduled exports of any export kind.

## Cycle

1. **Generate** — `GET /document-engine/templates/{templateId}/download`
   delegates to `TemplatesService.download`: the system generates the template
   with its signed identity and structure sheet. There is no Excel seed,
   layout or default; the upload returns values only.
2. **Upload** — `POST /document-engine/imports` delegates to
   `ImportService.upload`: upload gate, Excel guard, signed-identity
   verification, staged rows. A `document_engine_jobs` row records the stage.
3. **Preview / diff** — `GET /document-engine/imports/{id}` returns the batch,
   its staged rows (capped by `max_preview_rows`) and a diff summary
   (create/update/unchanged/skip/error, changed cells).
4. **Approve / apply** — `POST .../submit` and `POST .../decisions` delegate
   to the pipeline's submit/decide, inside the request transaction, with the
   existing entry/review permissions and region rules.
5. **Rollback** — `POST .../rollback` delegates to the pipeline undo door
   (step-up inside), gated by `allow_rollback`.
6. **Master import** — `POST /document-engine/master-imports`, `GET .../{id}`,
   `GET .../{id}/diffs`, `POST .../{id}/apply` delegate to
   `MasterImportService`.
7. **Wizard preview** — `POST /document-engine/mapping-preview` (exact, alias,
   then similar headers at `mapping_min_score_percent`) and
   `POST /document-engine/cleanup-preview` (whitespace, dates, numbers,
   yes/no, list matching with suggestions). Both store nothing; the stored
   import still runs the guarded pipeline.
8. **Export** — `POST /document-engine/exports`, `GET /document-engine/exports`,
   `GET /document-engine/exports/{id}/download` delegate to the one export
   door, so each kind keeps its permission, owner, audit and expiry rules.
9. **Scheduled export** — `/document-engine/schedules` CRUD plus
   `POST .../{id}/run`. A schedule names any export-door kind, a cadence
   (daily/weekly/monthly), hour/minute and timezone offset. The unattended
   pass (every 5 minutes in the worker role) starts due schedules as their
   owner through the export door, records the outcome and advances
   `next_run_at`; a failure is stored in `last_error` and audited. Legacy
   Master/report schedules remain listed beside the unified ones.

## Settings (Settings > Data > Document engine)

Key `document_engine`, complete from the screen: master switch; template
generation, import, master import, export, scheduled exports and unattended
switches; preview-before-apply and approval requirements; rollback switch and
window; mapping wizard switch and score floor; cleanup switches; preview row
cap; schedules per user and minimum interval; audit/job retention; done and
failure notifications. Changed by a System Admin with reason, step-up and
If-Match; audited (`document_engine_settings_update` plus the engine trail).
Defaults keep every existing door on.

## Permissions, RLS, audit

Existing permissions only: each step keeps the permission of the door it
delegates to (templates view/import, settings edit for settings, the export
kind's own rule). The three tables (`document_engine_jobs`,
`document_engine_schedules`, `document_engine_audit`) have RLS enabled and
forced, policies naming definer/reset roles only (never PUBLIC), no app-role
grants, and are reached only through SECURITY DEFINER doors with grant-gate
caller checks (owner or settings admin). Every stage move, schedule change,
run outcome and settings change writes an audit row; `GET /document-engine/jobs`
and `GET /document-engine/audit` read the caller's own trail (all rows for a
settings admin).

## API

OpenAPI tag `document-engine` in `contracts/openapi.yaml`; the generated web
client (`apps/web/src/api/schema.d.ts`) carries the same paths and operations.
