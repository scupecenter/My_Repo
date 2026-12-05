# CP-02: personal labels on snags, issues and warehouse items

Date: 2026-12-05. Owner: Registers agent. Status: ready PR; auditor verifies.

## Why

Row CP-02 of the joint review (area 5): personal labels (0740) work on sites, register records, tasks (1446) and
document slots (1446), but not on QC snags, Issue Log records or warehouse items, all labelled things in practice (a
snag's trade, an issue's area, an item's class). The zod enum was the only gate: same table, same component.

## What

- New migration `4129_labels_snag_issue_warehouse` (byte-identical mirror), the 1446 pattern: the CHECK on
  `user_label_links.kind` widens to `('site','register_record','task','document','snag','issue','warehouse_item')`
  and the kind lists inside `label_assign` and `label_links` are patched in place. No new table, routine or grant;
  ownership and grants stay as 0740/1446 left them; the context rule is unchanged (a context belongs to
  register_record only, so the new kinds take none). Audit row.
- API: the `KIND` enum of `LabelsService` gains the three kinds.
- Contract 0.15.4129: `LabelLink.kind`, the assign/unassign bodies and `GET /labels/links?kind=` gain `snag` (a QC
  snag id), `issue` (an Issue Log record id) and `warehouse_item` (a warehouse item id); schema.d.ts regenerated in
  kind (hand-edit matching the generator output, the four label spots; `Follow.entity_type` is not a label kind and
  is untouched).
- Web: the existing `LabelPicker` on the snag card (`SiteSnags.tsx`), on each realised issue row of the risk drawer
  (`P4cPanels.tsx` RiskIssues) and as a Labels column of the warehouse items table (`Warehouse.tsx`). My Labels
  groups the three new kinds like the others (muted ids; there is no detail route to link to). EN/AR strings
  `labels.snag_item` / `issue_item` / `warehouse_item`.
- Test: `labels.test.ts` round-trips assign/links per new kind and checks a context on `snag` is refused (422).

## Gates

Parse-gate (TS transpile), marker grep zero on added lines, mirror byte-check, empty-blob guard, no `version:` or
CHANGELOG touch. API tests run in CI (no local postgres).
