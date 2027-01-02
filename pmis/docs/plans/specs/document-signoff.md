# Spec: Document sign-off (ENG-15, migration 1453, contract 0.15.1453)

## Goal
Let a document be signed off electronically, with the sign-off stamped on a copy of the file, the original untouched, and the full history kept (a revocation is a new row, never a delete).

## Design
- Table `document_signoffs` (insert-only; a revocation is a row with `revokes_id`). The application role gets SELECT and INSERT only, behind row-level rules: read only where the document itself is visible (the region rule of its slot or archive row, `signoff_doc_visible`, also for an old version), insert only with `sign_documents` for the region (a revoke needs no right, see below). A trigger enforces the level order (1 then 2, different people), the switch (raises `feature_off`), and the region check (`signoff_actor_may`). A revoke is the exception to the right check: its signer, or a System Admin, may revoke without `sign_documents` and after the file was withdrawn or replaced (the site, region and hash come from the row being revoked); the level-order rule for revokes (level 2 before level 1) still holds.
- Permission action `sign_documents` (default off, region-scoped, in the grid) wired like the other actions: catalogue, permissions service, me/access, prisma enum, openapi enum, admin handler, EN/AR.
- Setting `docs.signoff` {enabled, steps, corner, page}, off by default, guarded like the other switches (`admin_save_signoff_settings`; `signoff_settings_json` for reads). `GET /signoff-settings` serves the non-secret switch to any signed-in user.
- `GET /documents/signoffs?kind&ref` lists a document's sign-offs and the level open to the caller; `POST /documents/signoffs` signs (step-up, signer from the session); `POST /documents/signoffs/revocations` revokes with a reason; `GET /documents/signoffs/{id}/copy` opens the stamped copy or the certificate.
- Stamping uses pdf-lib (pinned). The API resolves the document through its own SQL (the document view is not granted to the role), copies the file to `signoff/<uuid>`, stamps PDFs, and writes a one-page certificate beside any other type. Image files are excluded. pdf-lib's standard fonts are Latin-only, so a non-Latin signer name falls back to the employee id and a note on the stamp; the name itself is always recorded in the row.
- Web: one shared `SignoffPanel` (toggle button with Tip and aria-label, inline panel) mounted on site/register document rows (DocSlots), the Library form result, and Archive rows. The grid is not mounted: its cells carry no file id.
- New error code `feature_off` in the contract (the trigger raises it; it was unmapped before and would have been a 500).

## Versions
- A sign-off belongs to one file version (the file id). A new version of the document is a new file and starts with no sign-off; the sign-offs of the replaced version stay as history, readable (and revocable by their signer or a System Admin) but the replaced version cannot be signed again. The panel lists the current version only.

## Not in this change
- No change to the workflow approvals themselves; the sign-off only borrows their level count. No e-mail or notification on signing. DocumentsGrid cells show no sign-off state.

## Tests
Web: setting (step-up, version, validation), Settings screen, sign/revoke flow, the shared panel; DocSlots tests unchanged in meaning (wrapped in a query client). The stamp helpers were checked visually (rendered PDFs). `signoff-guard.test.ts` (API, documents database) covers the switch, the level order, the right, the revoke rules (level 2 before level 1, signer or System Admin, a reason, once only, after a withdrawal and without the right), insert-only history, and visibility of a row and its copy. SQL and API tests are not run locally (no database); CI is the first run.
