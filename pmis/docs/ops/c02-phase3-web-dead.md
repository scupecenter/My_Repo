# C-02 phase 3: dead web code removal (record, restacked 2026-12-16)

Record of #1461 (branch chore/c02-phase3-web-dead). At its head it removed 26 unused exports across 21 files under apps/web/src. Restacked on current main, 24 of those names are already absent from their files on main (verified name by name in the 21 carrier files, and the three-way merge of every code file except `components/P4cPanels.tsx` equals main), so this carrier deletes no code; it only lands this record.

## Already removed on main (24)

Hooks and api helpers: useVoidDocument, useUpload, useSetPipelineVariant, useTaskSla, useTaskSave, useSlaMasterColumns, useScenarioRules, useRecordVersions, REJECT_REASONS, POLL_MS, SITE_MASTER_MENU_KEYS.
Components: TaskCard, SitesTreemapCard, PipelineFunnelCard.
Types: Sel, OrgDb, NavSubHeadingT, NavHeadingT, MediaGeo, CfgDb, AdminDb.
Other: conditionLabel, REGISTER_LAYOUTS, TASK_ERROR_CODES.

## Kept on main, not deleted here (2)

`AdvanceSelect` and `WarehouseOrderSelect` in `components/P4cPanels.tsx`: current main carries them with fill-on-pick (`onPicked`) behaviour and a note that the RegisterDrawer wiring lands after the related carriers, so deleting them now would contradict main. They stay until that wiring lands or a fresh scan proves them dead again.

Kept earlier at rebuild, both with callers: useIssueStoppedRows and useBulkTaskPatch.
