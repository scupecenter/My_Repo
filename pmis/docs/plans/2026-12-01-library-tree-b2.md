# Library side tree, Forms and site documents (L-Tree batch 2)

- `pages/library/Forms.tsx`: the tree is stream > form. A stream is an Archive group (the same `/library/archive` read the Archive page uses); a form belongs to the stream of the document type it produces. A node sets the `stream` and `f` URL parameters; the list filters on the client, composed with the search box. The filtered count and Clear cover the tree filters.
- `components/SiteDocuments.tsx`: the tree is document type > status, from the same `/documents` read without the type and status filters (no new endpoint, no contract change). A node sets the `doc_code`/`slot_status` filters the tab already has. Only the site-level list has a tree; the per-record panels (task drawer, register record) stay flat, per the spec.
- Both trees render only when their `ui.features.tree` switch (`forms`, `site_documents`; migration 1371) is on.
- Tests: libraryTreeB2.test.tsx (unit, with the switch-off cases), Playwright library-tree-b2.spec.ts (English and Arabic).
