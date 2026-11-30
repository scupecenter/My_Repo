# Related records: show all (L-A2)

The Related records panel of a site, company, task, snag, document or warehouse item lists the first five records of each group and the group's count. Where the count is higher, a "Show all" button loads that one group in full (up to 200 records).

- API: `GET /entities/{kind}/{id}/related?group=<group>[&register_key=<key>]` returns only that group, with all its items. Without `group` the answer is unchanged.
- Rights: unchanged. The same module and region checks and row-level security apply, so a group the caller may not read is still left out whole.
- Nothing is stored, no migration, no setting. The button shows only where a group has more records than listed.

## Meetings (L-A2 extension)
`meeting` is now a kind of the related panel: `GET /entities/meeting/{id}/related` lists the sites named by the meeting's actions, and a site's panel lists the meetings that have an action on it (group "Meetings"). Rights: the meetings module view in the meeting's region (a meeting you may not read is a 404), the sites module view for the sites. There is no wiki module in the application, so no wiki kind exists; it can be added as one more kind in `entity-related.service.ts` when a wiki is built. L-A1 (the panel on site, company, task, snag, document and warehouse item) is already on main (0.15.904).
