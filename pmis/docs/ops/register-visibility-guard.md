# Register read-visibility guard (LH-6, step 1)

`node tools/check-register-visibility.mjs` reads the API source and lists every method that reads `register_records`, and how the method limits the read: the module region list (`requireRegions`), a region filter (`is_global` or `region_id = ANY`), the database policy helper, or nothing visible in the method (the `register_records` row policy still applies in every case).

It only reports. It changes no behavior and no visibility. In CI it runs as a report step and always passes. `--strict` fails only for a method that is not in `tools/register-visibility-baseline.json`; `--update-baseline` rewrites that file.

The list of differences for review (step 2) is the output of the script. Methods without a visible limit in the method today:

```
  region_filter: 14
    dashboard/dashboard-ops.service.ts:638 invoicesSection (register_records)
    dashboard/dashboard-ops.service.ts:650 warehousePendingSection (register_records)
    dashboard/dashboard-ops.service.ts:661 staleSection (register_records)
    dashboard/dashboard-ops.service.ts:685 financeSection (register_records)
    finance-hub/finance-hub.service.ts:65 invoices (register_records)
    follow/follow.service.ts:68 mine (register_records)
    registers/registers.service.ts:247 list (register_records)
    registers/registers.service.ts:972 legacyProposal (register_records)
    search/search.service.ts:133 rowsFor (register_records)
    templates/templates.service.ts:432 prefillRows (register_records)
    templates/templates.service.ts:584 siteRows (register_records)
    views/filter-catalog.service.ts:714 resolveOptions (register_records)
    views/filter-catalog.service.ts:879 values (register_records)
    views/saved-views.service.ts:310 checkDraftTarget (register_records)

  none: 13
    contractors/contractors.service.ts:61 gridPowerOpticalFiberCounts (register_records)
    custom-registers/custom-registers.service.ts:95 read (register_records)
    dashboard/dashboard-extras.service.ts:336 kpiValuesForJob (register_records)
    dashboard/dashboard-extras.service.ts:358 counterSources (register_records)
    documents/documents.service.ts:527 syncRecordById (register_records)
    documents/documents.service.ts:535 recordOwner (register_records)
    logs/logs.service.ts:249 fieldDtos (register_records)
    logs/logs.service.ts:305 visibleChanges (register_records)
    qc/snags.service.ts:1 (top level) (register_records)
    registers/registers.service.ts:378 baseSelect (register_records)
    registers/registers.service.ts:1020 comments (register_records)
    views/filter-catalog.service.ts:266 sites (register_records)
    warehouse/warehouse.service.ts:1 (top level) (register_records)

  module_regions+region_filter: 4
    documents/documents.service.ts:491 recordCtx (register_records)
    insights/insights.service.ts:223 recordTimeInState (register_records)
    media/media.service.ts:103 branches (register_records)
    site-master/site-master.service.ts:277 sources (register_records)

  module_regions: 1
    registers/registers.service.ts:431 listRecords (register_records)

without a visible region limit in the method (RLS on register_records still applies): 13
```

The script is a heuristic read of the source (one method at a time); a method that builds its filter in a helper shows as "none" and needs a look. The actual one-rule visibility change is step 3 and is not part of this PR.
