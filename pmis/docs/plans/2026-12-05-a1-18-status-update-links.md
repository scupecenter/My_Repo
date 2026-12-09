# A1-18 (LNK-28): status updates link to a site, a task and an issue

Deep review 2026-12-05, area 1, row A1-18 / LNK-28, verdict ينفذ. Finding (functional review A-30 / D-50, `schema.prisma` `StatusUpdate`): a weekly status update held only free text, so the site, the task and the issue it was about lived inside the summary with nothing stored to link or to filter on. No carrier PR existed.

## What changes

- `status_updates` gains `site_id`, `task_id` and `issue_id` (all nullable; existing rows stay unlinked). Each is a foreign key (`sites`, `task_instances`, `issues`; `ON UPDATE CASCADE`) with a partial index. The links are optional and independent: an update may name any subset.
- `x_status_post` takes the three ids as new optional parameters. `x_status_edit` takes them behind `p_set_links`: true replaces the whole link set (a null clears a link), false leaves the links untouched. Both validate every given id: the row must exist and be visible on the Sites regions of the caller, and a task or an issue given together with a site must belong to that site (`validation_failed`, `not_found` on the field). The audit rows record the links (post: after; edit: before and after).
- `pmis_definer` gains `SELECT` on `task_instances` and `issues` for the validation only (`sites` was granted in 0031). `pmis_app` gains nothing: the updates stay written only by `x_status_post` / `x_status_edit`, as 0031 and `app_grants.sql` record. No RLS change.
- Contract 0.15.5130: `StatusUpdateInput` and `StatusUpdatePatch` gain the optional `site_id` / `task_id` / `issue_id`; `StatusUpdate` gains the resolved `site` (code and names), `task` (code and names) and `issue` (title and the id of its register record, which the drawer link `/registers/issues?record=` uses). The stored issue id is the logical record (the entity_id): every version of the issue shares it, so the link survives a new version of the record.
- Web: the update dialog picks the site (the register SitePicker), then the task and the issue of that site; picking another site clears the two. The list shows the links as chips that open the site page, the task in the inbox and the issue drawer. The server accepts a task or an issue without a site; the dialog scopes the picking to a chosen site because there is no global task search to pick from.

## Why this shape

- Nullable columns, no backfill: the finding asks for the links to be stored, not for a guess at old summaries. Existing rows keep their text only.
- The write rules stay in the database doors: the validation (existence, visibility, site match) runs where the row is written, so every future writer gets the same checks, and the audit trail keeps the links with the before/after.
- `p_set_links` on the edit mirrors the partial-update rule of the API: an edit of the health or the summary never touches the links, and a link edit replaces the set so a cleared link is explicit (a null), never ambiguous.

## Tests

- `pmis/apps/api/test/x-status.test.ts` gains the "A1-18 status update links" suite: storing and resolving the links with the audit rows; refusal of an unknown, invisible or mismatched link with nothing stored; the replace-the-set edit with a null clearing a link; an unrestricted lead linking any visible site.
- `pmis/apps/web/src/pages/StatusUpdates.test.tsx`: the link chips render with their hrefs, and an update without links shows no link row.

Migration 5130, mirror `db/sql/5130_status_update_links.sql` (byte-identical). Migration number checked free against every open PR title on 2026-12-05 (main max 5067; 5068, 5121, 4125-4127 taken by open heads).
