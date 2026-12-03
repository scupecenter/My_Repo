# Plan markup pins (PM-1, snag pinning)

Status: built (draft PR #1923). Contract 0.15.2400, migration 2400 (mirror `apps/api/prisma/migrations/2400_plan_markup/migration.sql`, kept byte-identical to `db/sql/2400_plan_markup.sql`).

Opens a site plan in the app and lets teams point at exact spots on it: pins linked to existing QC snags, and simple drawing on top of the sheet. Works on a phone.

## What it does

- **Plan sheets**: a PDF or an image file of a site with a title (1 to 200 characters). One current file per sheet, up to 50 MB, kept in the object store like snag photos. `page_count` is read from a PDF. A sheet is archived with a reason, never deleted.
- **Pins**: a point (`x`, `y`, each 0 to 1 of the page) on a page of a sheet, linked to one existing snag (the pin only references the snag; snags are not copied), with an optional note of up to 500 characters. A pin can be moved and removed (archived).
- **Markups**: a simple drawing on a page with a colour: freehand, arrow, rectangle or ellipse, stored as normalised points. A markup has no record link. It can be removed (archived).
- **Screens**: the Plans tab of the Site page (list, upload, archive) and the plan viewer (zoom, pins, drawing tools). Settings > Interface has the switch.

## Endpoints

`GET/POST /sites/{id}/plans`, `GET /plans/{id}`, `GET /plans/{id}/file`, `DELETE /plans/{id}`, `POST /plans/{id}/pins`, `PATCH/DELETE /pins/{id}`, `POST /plans/{id}/markups`, `DELETE /markups/{id}`. Each one runs through a database function (`pm_*`); the tables are written only by those functions.

## Feature flag

- The section `plan_markup` {enabled} of the guarded `ui.features` setting is seeded **false**. While it is off, every `/plans` endpoint answers as if the feature does not exist (the database functions check the switch), and the screens hide their entry points. An admin turns it on in Settings > Interface.

## Rules

- Coordinates are normalised to the page (0..1), so a pin stays in place at any zoom or size.
- Region rules: a sheet belongs to the region of its site. `view` on the region reads; `edit` writes. Pins and markups follow the region of their sheet (RLS through the sheet). No permission key is added or widened.
- Archived, never deleted: sheets, pins and markups keep their rows; every write is audited.
- Contract label `0.15.2400`; the Versions-list line is updated, `info.version` stays as it is.

## Tables (migration 2400)

`plan_sheets`, `plan_pins`, `plan_markups`, each with row-level security through `_rls_apply`, grants only to the definer role. They are new tables: they were flagged for the owner's decision before this was built, and the PR stays a draft until that answer is recorded.

## Not in this change

- A pin that is not tied to a snag (pins on work items or free notes).
- Text markups and per-pin status or title (the snag carries its own status and title).
- Deleting sheets, pins or markups.
