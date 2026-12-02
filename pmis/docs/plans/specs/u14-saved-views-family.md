# U-14 Saved views family (Documents grid joins saved views)

Source: unification proposal U-14 (unification-opportunities-2026-12-02). Approved to build by the owner through the main agent, 2026-12-03. Migration range 3990 to 4029.

## Scope and what stays
- The Documents grid kept one private column set per person in `document_grid_views` (0097, doors `GET` and `PUT /documents/grid/view`). Its filters were not saved at all.
- The grid now uses the saved views store with the screen key `documents-grid` (module `sites.documents`, as `library-archive` and `library-media`). It gets the same Views bar as every other list: save, name, share to roles, groups, people or everyone (`views.share`), version, deactivate, import, default, home pin.
- A view holds the grid state: Site ID paste, cell status, upload dates and the visible columns (`filters.cols`, document codes; empty means all).
- **Save columns** keeps its button and test ids. It updates the person's view "My columns" (creates it as their default on first use).
- **First use after this change:** if the person has no view on the screen and an old column set exists, the grid imports it once as "My columns" through the existing `POST /saved-views/import` (idempotent per local id) and sets it as the default. Nothing is deleted or moved in SQL.
- `document_grid_views` and its two doors are NOT dropped and not changed: they are read once for the import and stay for older clients. No feature is lost. Retiring them is a later decision for the owner.
- `workflow_views` (stream filters of a workflow definition) is a different thing and is untouched. `user_default_views` already is the default-per-screen table of saved views. `home_view_pins` already pins saved views. The dashboard default filter and the table layouts (FR-12) are personal display state and belong to U-13, not here.

## Migration 3990
`sv_screen_module` gets one `WHEN 'documents-grid' THEN 'sites.documents'`, patched in place and idempotently into the definition in force (the 0366 and 0396 way). No table, no key, no permission, no grant, no RLS change, no data change. Mirror `db/sql/3990_saved_views_documents_grid.sql` is byte identical.

## Security
Reading a view needs the module `sites.documents` view right (`sv_module_ok`); a shared view that filters on regions is bounded by that module's regions, as for the other Library screens. The columns stored are document type codes the grid already shows to the person; the server strips nothing new.

## Tests
Web: `DocumentsGrid.test.tsx` (the old column set becomes "My columns" and the default; Save columns writes the saved view). API: `saved-views-screens.test.ts` expects `documents-grid` to map to `sites.documents` (runs in CI on PostgreSQL only; not run locally).
