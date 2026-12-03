# A site on a weekly status update (links gap 28)

Migration 4230, contract 0.15.4230. Plan: `docs/plans/2026-12-03-status-update-site.md`.

## Requirement
`status_updates` stored a region or team only. An optional site, off by default, so a saved update says which site it is about. No task or issue link.

## Rules
- `status_updates.site_id` nullable FK to `sites`, partial index; existing rows NULL; rows are never removed.
- Guarded setting `status.site_link` {enabled}, seeded false; changed only by `admin_set_status_site_link` (System Admin or all-regions delegate of admin.settings, reason, If-Match, audit `status_site_link_update`); insert, update and delete guards cover the key.
- `x_status_post` takes a site; `x_status_edit` takes a site and a set flag (clear versus leave). A site is accepted only while the switch is on (else 403), only a site the caller may view (else 404), and on a region update only a site of that region (422 `/site_id`).
- Reads add `site {id, site_code, name}` and a `site_id` filter.
- No new permission key or role.

## API and web
`GET/POST/PATCH /status-updates` carry the site; `GET/PUT /settings/status-site-link`. Site picker, chip and filter in the Weekly status page; the switch in Settings > Screens > Weekly status.

## Tests
`apps/api/test/x-status-site.test.ts`, `apps/web/src/pages/statusSiteLink.test.tsx`.
