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

## API
`GET/POST /knowledge-base/articles`, `GET/PUT /knowledge-base/articles/{id}`, `POST .../status`, `GET .../revisions`, `POST .../files`, `DELETE .../files/{file_id}?reason=`, `GET/PUT /settings/knowledge-base`.

## Screen
List with search, category and status filters; reader with a safe Markdown subset (no raw HTML; links only to app paths or https); editor with English/Arabic fields, audience roles, preview and reason; attach from a Document Library search. Works on phones (single column, 44 px touch targets in the top bar). English and Arabic (RTL).

## Open points
- The request named "file_sources". No such name exists in the repo; it is read here as links to Document Library files. Confirm or correct.
