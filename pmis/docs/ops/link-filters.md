# Has / has no link filters and roll-ups (L-A7)

The filter builder of every register (and the saved views built on it) offers new number fields, group "Related records", read from the declared links (Settings > Register links):

- `Has link: <field>` for each link field of the register: 1 when the field holds a link, 0 when empty. "Has" is = 1, "has no" is = 0.
- `Records linked to this one (all registers)`: how many current records of other registers name this record through a declared link. Shown only for registers that are the target of a link.
- `Linked records: <register>`: the same count for one register that links to this one.

Use the normal number operators: "has" is more than 0, "has no" is equal to 0, a roll-up is any comparison (for example 3 or more).

- Rights: the counts are read with row-level security, so a record the caller may not read is not counted. The list's own region and module checks are unchanged.
- New links added in Settings appear as filter fields without a release. No migration, no new setting.
- Cost: each count is a subquery per row, like the existing site "related records" filter fields (N-089).

## Roll-up column (L-A7 extension)
The register table has a column "Links (out / in)", hidden until a user adds it from the header menu (personal or admin column order, as any column). It shows, per record, how many declared links the record fills and how many current records of other registers name it. `POST /registers/{key}/link-counts {entity_ids}` (up to 200, one page) feeds it, and is called only while the column is shown. Records the caller may not read are not counted (row-level security), and only records of the caller's regions in that register get a number. The card/grid layouts do not show it.
