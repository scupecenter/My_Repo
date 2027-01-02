## 2026-12-06: Wiki — history, site links, search and section switch (FT-08, migration 8066)
**New**
- Page history: every save keeps the previous text in `wiki_page_versions`, and the page shows its history (version, title, who changed it and when).
- Linking pages to sites: the `wiki_page_sites` table; the reader sees only the sites they are entitled to see, and links to sites the writer cannot see remain after their save.
- Search in the wiki list (title and text) and filtering pages by site (`q` and `site_id`).
- Hiding a page instead of deleting it (`POST /wiki/:id/hide`): a hidden page is 404 on every read, and its row, history and links remain.
- The section switch in Settings (Documents > Pages): turning writing on/off and a maximum text length, in the hands of the System Admin with a reason, If-Match, audit (`wiki_pages_update`) and a step-up. Turning it off makes every write 409 while reading continues.

**Security**
- Writing (create/edit/hide) requires `documents.edit` for all regions; a region-scoped holder is refused with 403. No new permission keys and no grant widening.
