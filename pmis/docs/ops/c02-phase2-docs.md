# C-02 phase 2: documents consolidation (as-built)

Phase 2 of the C-02 cleanup covers items 1 to 3 of the spec (documents only, no code).

## Item 1: one home per kind
Verified on main: `docs/README.md` already declares the homes — `docs/spec/` (business rules
and live specs), `docs/specs/` and `docs/plans/specs/` (per-change specs), `docs/plans/`
(dated plans and owner decisions). This PR adds the missing `changelog-fragments/` row to that
index so every folder is declared.

## Item 2: the stray top-level ui-review notes
Already resolved on main: there is no top-level `docs/` folder; the ui-review notes sit with
the other review notes in `docs/plans/ui-review/`.

## Item 3: review, handover and fragment files
Inventory on main: `docs/review` and `docs/handover` no longer exist. The 114 files of
`docs/changelog-fragments/` are read by a tool (`tools/assemble-changelog.mjs`, N-027) and
stay. Nothing left to archive.

## Item 5 tooling (the scan the spec asked CI to run)
`tools/checks/check-dead-web-exports.mjs` is available to run by hand: an exported name of `apps/web/src` with
no reference in any other file is a dead export. Baseline
`tools/checks/dead-web-exports-baseline.txt` (414 rows at the baseline date) is the allowed list
while the phase-3 cleanup PRs (starting with #1461) shrink it; a NEW dead export fails the
script, and a cleanup deletes the row in the same PR. Adding it as a CI step is a separate proposal for the owner of the CI configuration. Record a fresh baseline only from a clean
main, with `--record`.
