# ChooserSelect: data-driven selects in Settings, slice 1 (as-built)

As-built record of draft PR #1862 (branch `feat/select-chooser-settings-1-r`), written from the code at head db2a37283. The branch is stacked on #1861 (`feat/e3-chooser-base-r`) and contains it; this document covers only what #1862 adds on top.

## What this branch adds

- `apps/web/src/components/ui/ChooserSelect.tsx`: a single-choice field for a data-driven list, drawn by the one `Chooser` of #1861. Its props deliberately mirror a select element (`value`, `onChange` receiving the picked id, `options`, `placeholder`), so a screen swaps a `Select` for it without changing what it saves. `noneLabel` is drawn as a first option with the empty id where a "none" choice is allowed. Fixed short lists (a handful of known values) keep the plain `Select`; that split is stated in the component comment.
- Exported from `components/ui/index.ts`.
- Rollout, slice 1: five Settings screens move their data-driven selects to `ChooserSelect` - `DataQuality` (the region picker), `MatrixCoverage`, `RecycleBin`, `RegisterLinksPanel`, `StaffVisibility`.
- Tests: new `components/ui/chooserSelect.test.tsx`; the existing `pages/matrixCoverage.test.tsx` and `pages/recycleBin.test.tsx` are updated to the Chooser interaction.

## Unfinished at this head

- This is slice 1 only. The DS-4 stage-2b note (see `docs/spec/ds4-e3-one-choice-controls.md`, the HANDOVER entry of 2026-11-29) counts about 246 data-driven native selects on 115 screens to move to the Chooser; five screens are converted here, the rest remain on `Select`.
- Everything listed as unfinished in the base branch carries over, including the 37 raw `<select` elements that the new lint rule flags.
