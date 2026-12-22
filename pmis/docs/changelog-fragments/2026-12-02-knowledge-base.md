## 2026-12-02: Knowledge base (work-procedure wiki), item N-135

### Added
- Standard work-procedure pages inside the system (such as how to receive a site and how to raise a quality note), each page linkable to its screen and to specific roles, with search and attachments from the document library. Opened from Library > Knowledge base, and from the help button in the top bar when a page exists for the screen.
- Migrations 2730 to 2732: three tables (pages, revisions, file links), the `knowledge_base.settings` setting (off by default), the `knowledge_base` menu key, and the `knowledge` search collection.
- Writing uses the existing Library > Templates right with a mandatory reason and audit; no new permission key.

### Open
- The name `file_sources` in the request does not exist in the repository; it was interpreted as links to document-library files.
