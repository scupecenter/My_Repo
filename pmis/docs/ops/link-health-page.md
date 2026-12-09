# Link health page in Settings (web only, no migration, no contract change)

The link health report from the register links panel is now its own page: Settings > Registers > Link health (System Admin).

- **What it shows.** Every register link with its record count, the records whose value points to nothing (broken), and the records that have no link value (empty). A summary row gives the totals. Each link shows whether it is enforced (from the link catalogue).
- **Find and sort.** Search by register or field, filter (all, with broken links, with records that have no link, no broken links). The worst link is listed first.
- **Fix.** Each broken or empty record has a link that opens it in its register so the link can be set. Nothing is changed from this page.
- **Export.** "Export as CSV" saves the list that is on screen (broken and empty records, one row each).
- **Data and rights.** Reads the existing `GET /registers/links/health`. No new route, right, setting or table. The old place under Registers > Columns is replaced by this page.
- **Accessibility.** The export button and the fix links have a hover hint and an accessible name. English and Arabic keys are equal.
