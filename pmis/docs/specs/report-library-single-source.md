# Report library — one source, the rest consumers

Decision (isolated test 2026-12-12, duplication fix; rule 3):

- **Ready catalogue + run engine (source):** `reports/reports.service.ts` + `report-catalogue.ts`
  (this carrier): one `report_key` definition, run under the caller's grants, joins, designs, ranking.
- **Library organisation (source):** `reports/report-library.service.ts` (folders/tags carrier):
  folders, tags, assignment, suggestion. Its pure helpers are mirrored api/web by design
  (two packages, no shared workspace package); the mirror is pinned by tests in both places.
- **Sources / favourites / recent (consumer):** `exports/report-sources.service.ts`
  (settings/library carrier): indexes data sources and remembers favourites/recent.
  It is not a second library and must not grow folder/tag or run logic.
- **Scheduling / alerts (consumer):** the scheduled-reports carrier extends the one export
  schedule engine; PMO scheduled packs are a pack kind over the same scheduling, not a
  second scheduler. A pack whose source carrier has not merged shows a visible
  "awaiting source" state instead of silently skipping (owed in that carrier).
- **Metrics dictionary (source = tables):** `pmo_metrics` tables (PMO reports carrier);
  settings-held metric definitions in bundles are consumers and are removed at bundle merge.
- **OData (one door):** `bi/bi-odata.controller.ts` + `bi/bi-odata.service.ts` (BI carrier);
  PMO datasets arrive through the dataset-source seam (`PmoBiSource`), never a second controller.

Merge order that keeps every step green: ready catalogue -> folders/tags -> sources/settings ->
scheduling/alerts -> PMO metrics/OData datasets. The guard test
`test/report-library-single-source.test.ts` fails if a second library service or OData
controller reappears.
