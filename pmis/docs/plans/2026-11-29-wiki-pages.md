# Pages, a wiki linked to sites (N-096, C-098)

Migration 8042 (db/sql/8042_wiki_pages.sql), contract 0.15.8042. Additive only. Design to confirm with Ahmed: the work list gave one line ("Wiki/docs pages with links to sites", Documents > Pages).

- **Data**: `wiki_pages` (title, text, parent, version, hidden flag), `wiki_page_versions` (the earlier text of each save), `wiki_page_sites` (links to sites). RLS on all three, KEPT by `data_reset_plan()`, `pmis_reset_owner` grant. Setting `wiki.pages` {enabled true, max_body 20000}. Menu key `library.pages`.
- **Rights**: everyone signed in reads. Writing and hiding need `documents.edit` (an existing permission; nothing is widened). The settings need a System Admin (reason, step-up, audited `wiki_pages_update`).
- **Sites**: a page can link to 200 sites at most. The API returns and accepts only sites the caller can see (region security); a save keeps links the caller cannot see.
- **API**: GET/PUT /settings/wiki-pages; GET/POST /wiki-pages; GET/PUT /wiki-pages/{id} (PUT carries the version read, a stale one is 412); POST /wiki-pages/{id}/hide. Never deleted.
- **Web**: Library > Pages (list, search, filter by site, page view, editor, history). The text is plain: `#` heading, `-` bullet, nothing is run or fetched. Settings > Documents > Pages. EN and AR with RTL.
- **Not built**: no public pages, no attachments, no rich text.
- **Tests**: apps/api/test/wiki-pages.test.ts, Pages.test.tsx, e2e/wiki-pages.spec.ts (EN/AR).
- Customer docs: `docs/customer/wiki-pages.md`.
