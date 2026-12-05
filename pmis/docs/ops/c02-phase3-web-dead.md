# C-02 phase 3: dead web code removal (as-built)

As-built record of #1461 (branch chore/c02-phase3-web-dead), written from the diff at its head. 24 files under apps/web/src lose 210 lines (4 insertions are import-line adjustments). No whole file is removed; the change deletes unused exports.

## Removed exports and the proof they were dead

Each name below was greped word-exact across the whole web app (src/**/*.ts, src/**/*.tsx) at the branch head after removal: zero references for every one.

Hooks and api helpers: useVoidDocument, useUpload, useSetPipelineVariant, useSaveSnagSeverities, useSaveDocumentsQcSettings, useBulkTaskPatch, useTaskSla, useTaskSave, useSlaMasterColumns, useScenarioRules, useRecordVersions.
Components: TaskCard, SitesTreemapCard, PipelineFunnelCard, AdvanceSelect, WarehouseOrderSelect.
Types: Sel, OrgDb, NavSubHeadingT, NavHeadingT, MediaGeo, CfgDb, AdminDb.
Other: conditionLabel, validCoords (and the remaining names in the diff of the same kind).

They were dead in the ordinary way: exports written for a caller that was later rewritten or removed, with no import site left.
