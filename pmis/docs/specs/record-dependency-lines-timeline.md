# Dependency lines between the records of a register timeline (DAY1-49, decision 13 item 28)

The register timeline (V3, 0.15.575) draws every record with a date on a shared day axis. This adds an overlay that shows which records depend on which: one button in the timeline header, off until pressed, its state in the `deps` search parameter like the date-column choice.

## Placement

A record is placed at its **approval date, else its creation date**. The anchor is independent of the date fields chosen for the bars, so the lines stay put when the columns change.

## Lines

The declared register links (D60, table `register_links`, read through the existing `GET /registers/{key}/links`) say which data fields name another record. When such a field of a visible record names another record **on the screen** (matched by version id or entity id), one connector runs from the record depended on to the dependent record. A connector is dashed and in the late colour when the record depended on is dated after the dependent one (an order worth a look). A pair of records draws at most one line however many fields connect it. Self links, empty fields and targets off the screen draw nothing; when nothing on the screen is linked the header says so.

Read only: the overlay changes no date, link or permission. Hovering a line names both records.

## Reuse and overlap

- V3 (#566, merged): the row model `buildTimeline` and the day positions (`posPct`) are reused unchanged.
- V-4 (#905, open): the chain links of one row's own date columns are a different concept (within a row); this overlay connects **records**. The connector styling follows its lead. No shared code is edited, so the open PR is not blocked.

## No API or migration

The record payload already carries `approved_at`, `created_at`, `entity_id` and the link field values, and the links endpoint already exists. No endpoint, migration, grant or setting changes; the only contract edit is the history line.
