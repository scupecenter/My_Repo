# Related records: show all (L-A2)

The Related records panel of a site, company, task, snag, document or warehouse item lists the first five records of each group and the group's count. Where the count is higher, a "Show all" button loads that one group in full (up to 200 records).

- API: `GET /entities/{kind}/{id}/related?group=<group>[&register_key=<key>]` returns only that group, with all its items. Without `group` the answer is unchanged.
- Rights: unchanged. The same module and region checks and row-level security apply, so a group the caller may not read is still left out whole.
- Nothing is stored, no migration, no setting. The button shows only where a group has more records than listed.
