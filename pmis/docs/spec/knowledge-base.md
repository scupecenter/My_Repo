# Knowledge Base (SOP wiki), N-135

Status: draft build. Migrations 2730 to 2732. Off by default.

## What it is
In-system standard operating procedure pages (for example how a site is received, how a snag is raised). A page can be tied to one screen of the app and to roles. A person reads it in Library > Knowledge Base, or from the Help button in the top bar on that screen.

## Data (migration 2730)
- `kb_articles`: slug (unique), category, route (app path or null), roles (role codes; empty means every signed-in user), sort, status (draft, published, archived), title/summary/body in English and Arabic, version, audit columns.
- `kb_article_revisions`: one row per change (create, edit, publish, unpublish, archive, restore, attach, detach) with reason, author and a snapshot.
- `kb_article_files`: a link from a page to an existing Document Library file (`document_files.id`). No new file store. The file is downloaded with the existing `GET /files/{id}/download`.
- All three tables: RLS forced, access only through the database functions below; `REVOKE ALL ... FROM pmis_app` in `app_grants.sql`. The tables are KEPT by data reset (`data_reset_plan()` patched in place).
- Functions: `kb_enabled`, `kb_is_editor`, `kb_actor_roles`, `kb_can_read`, `kb_files_json`, `kb_article_json`, `kb_snapshot`, `kb_revise`, `kb_check_payload`; readers `kb_list`, `kb_get`, `kb_revisions`; writers `kb_save`, `kb_set_status`, `kb_file_attach`, `kb_file_detach`.

## Rights
- No new permission key. Writers are people who hold the existing `document_types` edit right in all regions (Library > Forms). Every write needs a reason and is audited.
- Readers: a signed-in person reads a published page when the module is on and the page audience is empty or includes one of their roles. Editors also see draft and archived pages and may write while the module is off.

## Setting (migration 2731)
Guarded setting `knowledge_base.settings`: `{enabled: false, help_button: true}`. Read with `GET /settings/knowledge-base`, saved with `PUT /settings/knowledge-base` (If-Match, reason), through `admin_set_kb_settings`. Settings > Screens > Knowledge Base.

## Navigation and search (migration 2732)
- Nav catalogue key `knowledge_base` (heading library). The menu entry is hidden while the module is off.
- Global search group `knowledge` (`kb_search_rows`), filtered by the same read rule.

## Knowledge governance for AI sources (platform review point 4, migration 2731)
Stored guarded setting `knowledge_base.governance` (off by default; stale days, expiry warning, require owner/approval, block expired/conflicted/stale citation), read and saved with `GET`/`PUT /settings/knowledge-governance` (reason, If-Match, audit) and edited in Settings > Screens > Knowledge Base with the citable and de-index lists. The lifecycle lives on the article row: `gov_owner_id`, approval (`gov_approved_by/at/version`, bound to the exact published version — a content edit stales it), `gov_review_at`, `gov_expires_at`, `gov_conflicts`, revocation. `PUT /knowledge-base/articles/{id}/governance` (editors, reason, If-Match, revision `governance`, audit; approver is not the owner; owner change clears approval; approve/revoke/restore). `GET /knowledge-base/governance/citable` is the indexing/citation gate (published, readable, governed; citation names slug, exact version, age, freshness); `GET /knowledge-base/governance/deindex` (editors) names every source to drop with its reason; `POST /knowledge-base/governance/evaluate` judges readable pages or an external list from the stored settings only. No new table; the columns are kept by data reset with the article.

## API
`GET/POST /knowledge-base/articles`, `GET/PUT /knowledge-base/articles/{id}`, `POST .../status`, `GET .../revisions`, `POST .../files`, `DELETE .../files/{file_id}?reason=`, `PUT .../governance`, `POST /knowledge-base/governance/evaluate`, `GET /knowledge-base/governance/citable`, `GET /knowledge-base/governance/deindex`, `GET/PUT /settings/knowledge-base`, `GET/PUT /settings/knowledge-governance`.

## Screen
List with search, category and status filters; reader with a safe Markdown subset (no raw HTML; links only to app paths or https); editor with English/Arabic fields, audience roles, preview and reason; attach from a Document Library search. Works on phones (single column, 44 px touch targets in the top bar). English and Arabic (RTL).

## Open points
- The request named "file_sources". No such name exists in the repo; it is read here as links to Document Library files. Confirm or correct.
