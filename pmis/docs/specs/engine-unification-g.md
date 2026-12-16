# Engine unification G: import, export/print, templates/forms (migration 10900, contract 0.15.10900)

One engine per concern, bottom-up. Upper layers (PMO, PMIS screens, dashboards, Report Center, mobile, Connect)
read and write through these engines; whatever can be unified is unified here, and every consumer keeps its own
storage, rights, region scope and audit rows. Nothing existing is deleted and no per-feature route moves.

## 1. Import engine — `apps/api/src/imports/import-runner.ts`

- Single pipeline: file checks (size, zip guard, `.xlsx`, hidden template sheet, template id, current version,
  header row), row limit (`import.max_rows`), refusal log, per-row errors, apply, success log.
- `ImportProfile` is what differs per importer: parse/validate/diff rows, apply through its own database door,
  optional undo. Migrated in this PR: holidays (`calendar.service.ts`), list values (`list-catalogues.service.ts`),
  daily plan (`daily-plan.service.ts`), companies (`company-onboarding.service.ts`), and the structure-proposals
  workbook opening (`structure-proposals.service.ts`, `openWorkbook`).
- Staging contract (`StagingImportProfile` + `runStagedImport`): preview stages and classifies rows
  (create/update/skip/unchanged/error) without writing target rows; apply writes per row so one bad row never
  corrupts the rest; report lists imported and failed rows with reasons; undo restores before-snapshots and never
  hard-deletes. First carrier: the client-setup migration import registers as profile `client_setup_migration`
  and consumes this contract over its `client_import_runs` / `client_import_rows` staging tables.
- Paste alignment (`parsePastedRows`): pasted TSV/CSV becomes the same staged rows — header matching
  case-insensitive, quoted cells keep delimiters, unknown columns reported (never silently dropped), row cap from
  the engines settings. Inbox alignment (`inboxToStagedRows`): email-in / intake / mailbox messages normalise to
  staged rows with source identity kept; sender verification, rate limits and the target door stay with the caller.
- Registry read: `GET /engines/import/profiles` (signed-in; keys, EN/AR labels, module, staged, undo, status).
  A carrier registers its descriptor at module init (`ImportProfileRegistry.register`) and then reads `migrated`,
  exactly as carrier export kinds register; the client-setup carrier does this in its own PR.
- Also migrated: register import batches share `openWorkbook` (guard, repack, unreadable explanation) in
  `templates/import.service.ts`; Master import shares `guardedWorkbookSource` in
  `master-import/master-import.service.ts` (its OOXML reader stays); intake submissions validate through the
  template/form engine; email-in normalises through `inboxToStagedRows`; paste alignment is served at
  `POST /engines/import/paste-preview` (stores nothing, settings row cap). The register-list paste/fill carrier
  keeps its bulk-patch door and consumes the same staged-row shape.

## 2. Export/print engine — `apps/api/src/exports/kinds.ts` + `export-door.*`

- One door: `POST /exports {kind, format?, params?}` (async kind → 202 job in `document_export_jobs`, sync kind →
  200 file), `GET /exports/kinds`, `GET /exports` (caller's own jobs across kinds, cursor paging, `?kind=`),
  `GET /exports/{id}/download` (dispatches to the kind handler).
- Kind registry: key, mode, EN/AR label, formats, permission module, `scope.kind` job kind, notify-on-done,
  download rule (owner / owner-or-admin), retention days, status. Migrated kinds: master, weekly_pack, site_pack,
  zip, media, audit_log, security_log, dashboard, daily_plan, error_report, announcement_answers — each handler is
  the existing service, so permission, region, owner, audit, rate limit, idempotency and expiry are unchanged.
- Carrier kinds register a handler (`ExportKindRegistry.register`) instead of building an export service: the PMO
  site package and bulk export are kinds `pmo_site_package` / `pmo_bulk` (job kind `pmo_export`, owner-only,
  7-day retention, pdf/xlsx/docx/png and zip). Print/PDF kinds render through `PdfService.renderHtml` (the one
  renderer) inside their handler; the door never renders.
- `disable_export` lock: `@ExportAction()` on door start and door download, listed in
  `test/export-lock-coverage.test.ts`; both the start of a job and the download of a finished one are refused
  while the lock is on. The `engines.export.enabled` setting additionally refuses new door starts when off;
  per-feature routes and downloads keep their own rules.
- Delivery: async jobs keep their handler's storage, expiry purge and owner read; notify-on-done follows the kind
  flag and the central notifications unit, with the handler's existing mail notice unchanged. CSV a kind or a
  carrier report writes goes through the one `exportCsvCell` (quoting + formula-injection guard). Scheduled exports
  keep `export-schedules.service.ts` and start the same kinds.
- Remaining exact: Report Center export (`report` kind, status `remaining`) registers when its carrier lands —
  its export handoff belongs to package E and is not edited here. Dashboard/daily-plan print sheets on the web
  keep their screens; their data exports are the sync kinds above.

## 3. Template/form engine — `apps/api/src/template-engine/template-engine.ts`

- One registry (`TEMPLATE_KINDS`): library, field_form, intake, record_template, custom_field, register, mail —
  EN/AR labels, owning module, allowed placeholders, status. Read: `GET /engines/templates/kinds`.
- One field-definition model (`FieldDef`): key, EN/AR labels, type (text, longtext, number, yesno, choice,
  multi_choice, date, datetime, email, phone, url, money, percent, user, site, company, file, signature),
  required, options, max length, hidden (never renders/exports/prints), personal (left empty in exports/prints
  without the personal-data right). Adapters map field-form kinds and custom-field/register-column rows onto it.
- One placeholder grammar: `{{path}}`, `{{path|filter}}`, `{{path|filter:arg}}`, `{{path|default:text}}` —
  dotted identifiers only, no expression language. Filters: upper, lower, trim, date, number, default.
  `placeholderErrors` refuses placeholders a kind does not allow, at save time in the owning door.
- One renderer (`renderTemplate`): text mode raw, html mode escapes every substituted value then sanitizes.
  One sanitizer (`sanitizeHtml`): tag/attribute allowlist, script/style/iframe/object/embed/form removed with
  content, `on*` and style dropped, href/src limited to http(s)/mailto/tel/data:image.
- One answer validator (`validateAnswers`): unknown keys refused, required filled, typed values; field-forms
  wording preserved. Migrated: field forms (`field-forms.service.ts` `checkAnswers`) and the consumers below.
- Render preview: `POST /engines/templates/render` renders the caller's own body/data, stores nothing, refuses
  disallowed placeholders; gated by the engines settings. HTML mode is only ever answered sanitized: with
  `templates.sanitize_html` off the html mode is refused (403), never answered as raw markup. The sanitizer
  repeats block removal until stable (nested spellings cannot reassemble a tag) and allows `data:image` only
  for png/jpeg/gif/webp (never svg).
- Also migrated: intake answer validation (`intake/intake.service.ts`, coercions and plain-text rule preserved),
  mail bodies render through the engine (`mail/mail.service.ts`, unknown placeholders kept), custom-field and
  register-column reads carry the shared `field_def`, record templates carry `template_def`, and the library
  changes read carries the library `template_def`. Storage, rights and audit stay where they are.

## 4. Settings, rights, audit, relations, search

- Setting `engines` (migration 10900, guarded by trigger): import {enabled, paste_max_rows 1–50000,
  inbox_enabled}, export {enabled, notify_on_done, retention_days 1–90}, templates {enabled, render_preview,
  sanitize_html}. Defaults keep every engine on, matching migrated behaviour. What each switch actually gates:
  `import.enabled` refuses template imports in the runner, the paste preview and the email-in inbox;
  `import.inbox_enabled` refuses email-in; `import.paste_max_rows` caps the paste preview; `export.enabled`
  refuses new door starts (per-feature routes and finished-job downloads keep their own rules);
  `templates.enabled` + `render_preview` gate the render preview and `sanitize_html` gates its html mode (above).
  `export.notify_on_done` / `retention_days` are the door defaults a newly registering kind inherits in its
  registry entry; a migrated handler keeps its own notice and expiry, which the registry records per kind.
  Change only through
  `PUT /engines/settings`: System Admin (`settings` edit, no region filter), reason, step-up, If-Match;
  audited `engines_settings_update` with before/after. Read `GET /engines/settings` with ETag and `can_edit`.
- Rights: no new permission key, role or grant. Registry reads are signed-in only and expose no data. Every
  import/export/form action keeps the right its door enforced before (calendars edit, register export grant per
  part and region, owner-only job download, field-form site view right, and so on).
- Audit: settings change (above); import refusals and successes keep their syslog lines and profile audit rows;
  export start/done/download keep each handler's audit rows; the door adds no duplicate row.
- Relations: import profiles → template definitions/versions and their target doors; staged runs → staging rows
  → target records (before-snapshots for undo); export kinds → `document_export_jobs` (owner, scope.kind) →
  stored file; template kinds → their stored definitions → rendered output (mail, generated document, print).
  Triggers: only the settings guard triggers of migration 10900; no new data trigger.
- Search: registry keys/labels are code, not indexed rows; imported/exported records keep their existing search
  indexing through their own doors. No new table, so no new RLS policy; the setting row is door-only.
- API/OpenAPI: contract 0.15.10900 paths and schemas in `contracts/openapi.yaml`. i18n: EN/AR labels live in the
  registries. The admin entry is Settings > Data > Engines (one card per engine, reason + step-up + If-Match + audit), with EN/AR labels and a mock door for tests.
- Tests: `test/engine-unification-g.test.ts` (staging/paste/inbox, kind registry and carrier registration,
  placeholder/render/sanitize/validate, field-forms parity) and the extended export-lock coverage.
