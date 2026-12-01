# Spec: Document sign-off (ENG-15, migration 1453, contract 0.15.1453)

## Goal
Let a document be signed off electronically, with the sign-off stamped on a copy of the file, the original untouched, and the full history kept (a revocation is a new row, never a delete).

## Design
- Table `document_signoffs` (insert-only; a revocation is a row with `revokes_id`). The application role gets SELECT and INSERT only, behind row-level rules: read by the document's region and visibility, insert only with `sign_documents` for the region. A trigger enforces the level order (1 then 2, different people), the switch (raises `feature_off`), and the region check (`signoff_actor_may`).
- Permission action `sign_documents` (default off, region-scoped, in the grid) wired like the other actions: catalogue, permissions service, me/access, prisma enum, openapi enum, admin handler, EN/AR.
- Setting `documents.signoff` {enabled, steps, corner, page}, off by default, guarded like the other switches (`admin_save_signoff_settings`; `signoff_settings_json` for reads). `GET /signoff-settings` serves the non-secret switch to any signed-in user.
- `GET /documents/signoffs?kind&ref` lists a document's sign-offs and the level open to the caller; `POST /documents/signoffs` signs (step-up, signer from the session); `POST /documents/signoffs/revocations` revokes with a reason; `GET /documents/signoffs/{id}/copy` opens the stamped copy or the certificate.
- Stamping uses pdf-lib (pinned). The API resolves the document through its own SQL (the document view is not granted to the role), copies the file to `signoff/<uuid>`, stamps PDFs, and writes a one-page certificate beside any other type. Image files are excluded. pdf-lib's standard fonts are Latin-only, so a non-Latin signer name falls back to the employee id and a note on the stamp; the name itself is always recorded in the row.
- Web: one shared `SignoffPanel` (toggle button with Tip and aria-label, inline panel) mounted on site/register document rows (DocSlots), the Library form result, and Archive rows. The grid is not mounted: its cells carry no file id.
- New error code `feature_off` in the contract (the trigger raises it; it was unmapped before and would have been a 500).

## Not in this change
- No change to the workflow approvals themselves; the sign-off only borrows their level count. No e-mail or notification on signing. DocumentsGrid cells show no sign-off state.

## Tests
Web: setting (step-up, version, validation), Settings screen, sign/revoke flow, the shared panel; DocSlots tests unchanged in meaning (wrapped in a query client). The stamp helpers were checked visually (rendered PDFs). SQL and API tests are not run locally (no database); CI is the first run.
