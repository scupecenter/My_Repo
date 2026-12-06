# A site on a weekly status update (gap 28)

Status: built, reconciled on 2026-12-05. The columns are the 5130 ones (A1-18, PR #2976); the switch is migration 5146 (mirror `db/sql/5146_status_link_setting.sql`), contract history 0.15.5146. Migration 4230 is dropped. The text below is the original plan (4230); where it says site column, read the 5130 columns.

## The gap
`status_updates` stored a region or a team only. The weekly draft reads the site's tasks, issues and MS6 live,
but the saved update named no site, so a week later nobody could say which site the note was about.

## What was agreed
An optional `site_id` on a status update, behind a Settings switch that is off by default. No task or issue link
(they move inside the week; the site is the stable anchor). No new permission: reading and writing stay exactly
what they are today (Sites view to read, the reassign right of the region or a System Admin to write).

## What was built
- `status_updates.site_id` (nullable, references `sites`) with a partial index. Existing rows keep NULL.
- The switch `status.site_link` (seeded `{"enabled": false}`) with the full `settings_guarded_keys()` insert,
  update and delete triggers, and `admin_set_status_site_link(enabled, reason, expected_version)` writing the
  audit action `status_site_link_update`.
- The write doors: `x_status_post` and `x_status_edit` are recreated with a site argument (edit also takes a
  set/clear flag, so clearing with `null` differs from leaving the site alone). Both doors run
  `x_status_site_check`: the feature is on (else 403), the site exists and is one the caller may view through the
  `sites` view right (else 404), and a region update names only a site of its own region (else 422 `/site_id`).
  A team update may name any visible site. Reads are unchanged in shape apart from the joined
  `site {id, site_code, name}` (null when none) and the `site_id` list filter.
- API: `GET`/`POST`/`PATCH /status-updates` accept and return the site; `GET /settings/status-site-link` for any
  signed-in user, `PUT` for a System Admin with step-up, If-Match and a reason.
- Web: the Update dialog shows a site picker when the switch is on (picking a site of a region update sets the
  region; changing the region clears a site that no longer fits; an edit sends `site_id` only when it changed,
  `null` clears). Rows show the site as a chip linking to the site page, and the toolbar filters by site. The
  switch lives in Settings > Screens > Weekly status.
- Mocks and tests: `x-status-site.test.ts` (API), `statusSiteLink.test.tsx` (web), MSW handlers mirror the doors.

## Rollout
Off by default. Enable in Settings > Screens > Weekly status. When off, a site on a write is refused; updates
already written keep their site in reads. Contract label `0.15.4230`.
