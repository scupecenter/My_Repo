# Site on a weekly status update (gap 28, contract 0.15.4230, migration 4230)

Status: built in this PR (clean rebuild of #2084 from current main). Additive. Plan doc: `docs/plans/2026-12-03-status-update-site.md`, original spec `docs/specs/gap28-status-update-site.md`, customer doc `docs/customer/status-update-site.md`.

## Scope

- `StatusUpdateInput`/`StatusUpdatePatch` gain the optional nullable `site_id`; `StatusUpdate` gains `site` (id, site_code, name; null = the update is about the region or the team as a whole, as before); `GET /status-updates` gains the `site_id` filter.
- Ships off: `GET`/`PUT /settings/status-site-link` holds the setting `status.site_link` (every signed-in user reads; a System Admin or an all-regions delegate of `admin.settings` writes, step-up, If-Match, audited `status_site_link_update`).
- A site is accepted only while the feature is on, only one the caller may view on `sites`, and on a region update only a site of that region (422 `/site_id`). The write right is unchanged (the lead rule of X7); the author may set or clear the site inside the week of the update.
- Settings screen `StatusSiteLinkSettings.tsx` (EN/AR); the site chip shows on the update row; SitePicker on the edit form.

## Tests

- API `x-status-site.test.ts`; web `statusSiteLink.test.tsx`; mocks `statusSiteLink.ts`, handlers updates.

## Excluded

- Several sites per update; site on other update kinds; any permission change.

## Connections checked

- Region scope of the update is enforced on the site pick; readers and writers of updates are unchanged; updates already written stay as they are when the switch is off.

## Rollout

- Off by default; enable in Settings. No data migration.
