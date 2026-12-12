# C-02: cleanup, phases 2 and 3 (draft scope, nothing moved)

Status: draft for the owner's review. Read-only inventory; no file is changed by this PR except this doc. The row has no path list, so this lists candidates and what to confirm.

## Rules for the whole cleanup
Small PRs, one theme each. No history rewrite. Public text uses generic names. Each PR runs the full CI and keeps the repo the system of record (HANDOVER, openapi Versions line only when the contract changes, EN/AR keys, tests). A candidate is touched only after it is confirmed unused or superseded.

## Candidates found (repo at main, 3571 tracked files)
1. Plans and specs folders. `pmis/docs/plans/` holds 123 files (dated plans, owner-answer logs, a `ui-review` set) next to `pmis/docs/spec/` (70 files) and `pmis/docs/specs/` (38 files). Two similar folder names (`spec`, `specs`) invite mistakes. Candidate: decide one home per kind (live spec, per-change spec, dated plan) and index it in `docs/README.md`.
   Done (2026-12-09): `docs/specs/` is merged into `docs/spec/` (60 files, no name collisions; every live reference updated). `docs/plans/specs/` stays the per-PR spec home: applied migrations and code comments reference it and migrations are never rewritten. The `docs/README.md` index is not added here (no README edits in builder PRs); it stays a candidate for the owner. Historical references in `HANDOVER.md`, the contract version history and `docs/archive/` keep the old path on purpose (history is not rewritten).
2. A stray top-level `docs/plans/ui-review/P9-warehouse.md` outside `pmis/`. Candidate: move it next to the other review notes.
3. Changelog fragments and review files: `pmis/docs/review` (xlsx draft, notes), `pmis/docs/handover`, `pmis/docs/changelog-fragments` (45 files together). Candidate: confirm which are still read by a tool (`tools/assemble-changelog.mjs` reads fragments) and archive the rest.
4. Legacy generator `build/` (11 Python files that built the first Site Master workbook). It is handled by C-05.
5. Dead code scan (not yet run): unused exports, unused i18n keys, unused mock handlers. Needs a tool run in CI, not a grep.

## Phases
Phase 2: items 1 to 3 (documents only, no code). Phase 3: item 5 (code), only after the owner confirms the list the scan produces.

## To confirm with the owner
What phases 2 and 3 mean in his plan, and whether the list above is what he meant. Collisions: check open PRs touching `docs/` before each cleanup PR.
