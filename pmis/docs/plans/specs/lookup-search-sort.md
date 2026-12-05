# Lookup column in global search and the list sort (REG-LOOKUP-SEARCH, 0.15.4091)

The lookup column (3904) resolves its value when a record is read and stores nothing. Two surfaces did not see the value:
global search reads `search_register_text` over the stored data, and the register list had no column sort. Both now work,
still without a stored copy (a copy goes stale and needs a trigger; the register_records row-trigger budget is nearly used).

## Global search
The `/search` registers group also matches `search_register_text` over `reg_lookup_apply(register_key, data)` - the stored
data plus the resolved lookup values - but only for registers that have an active lookup column (an EXISTS guard keeps the
per-row resolver off the registers that do not). The resolver applies the target register's view right and region rule, so a
search never sees a value the caller may not read. Ranking keeps the stored-text similarity; a lookup-only match ranks by its
stored fields. No new group, no index change (the trigram index on the stored text is untouched).

## Sort
`GET /registers/{key}/records?sort=<field>` sorts the page by the field's projected value; `-<field>` reverses.
- `<field>` is `created_at` or an active field of the register (checked; anything else is a 422). A lookup column sorts by its
  resolved value through `reg_data_for` - the same projection the list search and the record read already use.
- NULLS LAST in both directions through a sentinel value; ties break on (created_at, id) in the same direction, so the cursor
  stays an exact tuple: with a sort the cursor carries (sort key, created_at, id) instead of (created_at, id).
- Without `sort` nothing changes: creation order, the two-part cursor, the same queries.

## Not covered
- Sorting other list surfaces (documents, tasks): they have their own lists; the register list is the surface the row named.
- A UI column header that sends the parameter: the API accepts it now; a header control is a web row of its own.

## Load and safety
The sort key and the search match both read through functions that already run per row on these endpoints (the list search
filter calls reg_data_for the same way). The EXISTS guard keeps registers without a lookup column on the old plan. Rollback:
stop sending the parameter; nothing is stored.

Test: `apps/api/test/lookup-search-sort.test.ts` (creation, search hit by resolved value, both sort directions, 422, nothing stored).
