# Register-record dependency lines (item 28, spec first)

Status: spec only. Not built. The build starts only on Ahmed's go-ahead.

## Goal

On the site Timeline, show how the site's register records wait for each other, the same way the task Gantt already draws "waits for" lines between tasks: one line from the record that is waited on to the record that waits, red when the waiting record is dated before the one it waits for. Read only: links change only through the normal record flow.

## Data

- The lines come from the declared register links the platform already has (the same links `GET /registers/{register_key}/{entity_id}/related` lists, migration 0324): a link field of one register names a record of another (Procurement order -> request, invoice -> order, Change Control -> order, snag -> failing result record). Nothing new is stored; no migration, no new table, no permission change.
- Rights follow the records: a record and a line show only when the caller may view both registers in that record's region, exactly like `/related`. A link whose other side the caller may not see is left out, like a hidden register.
- Reading: one aggregated read is preferred over one `/related` call per record. Proposal: `GET /sites/{site_id}/record-links` returns the current links between the site's current records (register key, record id, entity id, link field, both directions deduped). Contract bullet and schema when built.

## Open decisions for Ahmed

1. Which date positions a record on the timeline. Records have no start/end like tasks. Candidates: the record's approval date, its creation date, or a per-register date rule (Dismantle already has work start / work end / RFD; Procurement has PR date / PO date). A per-register date rule is the most truthful and the most config.
2. Where the lines live: (a) an overlay on the existing site Gantt mixing task bars and record nodes, or (b) a separate "Records" layout next to Timeline / Network on the site timeline card. (b) is smaller and keeps the task view clean.

## Excluded when built

- Editing links or dates from the view (records change only through the normal flow).
- Cross-site links and voided records (left out, like `/related`).
- Cycle handling beyond drawing the lines as dated (registers do not order their links).

## Checklist when built

Covered and excluded places with reasons in the PR body, EN/AR keys, API and web tests, HANDOVER line, contract bullet under "## Versions", Arabic changelog fragment, docs line. Fresh migration/contract number scan against every open PR head right before the build; the next free number at last report is 1473 (item 29 holds 1472).

## Grouping consolidation

Spec at `docs/specs/gantt-grouping-consolidation.md` (stages 1-2 built, stage 3 spec only).
