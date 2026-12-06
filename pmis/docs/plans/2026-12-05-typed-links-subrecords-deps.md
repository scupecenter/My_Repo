# Typed links, sub-records and dependency scheduling (I-3) — plan

Date: 2026-12-05. Migration: 4241. Review: registers best-practice review §5.7 items 9–11 / §6.5 I-3.
Status: built (this PR). Nothing local.

## Decision

Links were declared but untyped (no link-type vocabulary, no reverse view), there were no
nested records, and no dependency concept between records (the timeline shows date bars
only). The site Gantt already computes a critical path at SITE level (SiteGantt.tsx);
this is the RECORD-level equivalent. All three are built on the existing
`register_links` / `register_records` model, Jira/Asana/ClickUp/Monday pattern:

- **Typed links.** `register_links.link_type`: relates_to | blocks | blocked_by |
  duplicates | duplicated_by (default relates_to), plus `reverse_label`. Saved through
  `register_link_type_save()` (admin, reason, audit). `register_links_of()` returns the
  type; `record_related_typed()` returns the related records of one record with the type
  and the direction (forward = this record holds the link field; reverse = another
  record's link field names this record). The existing `record_related()` shape is
  untouched, so the Related panel keeps working; the typed view is the next web slice.
  No seeded types: the meaning of each declared link is a decision per link (by the
  system owner), not something to guess in a migration.
- **Sub-records.** `register_records.parent_entity_id` (same register, same site, no
  cycles, depth-capped at 20). `record_set_parent()` (entry holder or admin, reason,
  audit; entry/in_review only — an approved record is never reparented in place),
  `record_children()` / `record_ancestors()` / `record_subtree()`. Monday subitems /
  Jira subtasks pattern, inside one register.
- **Dependencies.** `record_dependencies` (predecessor → successor, one date field each,
  lag in days; same register and site, no cycles). `record_dependency_save()` /
  `record_dependency_delete()` (entry holder or admin, reason, audit).
- **Auto-shift** folds into the existing `register_records_computed` trigger
  (`reg_computed_apply()`, patched in place like 0954): NO new trigger, the trigger
  budget does not move. When a predecessor's date field moves, its successors' date
  fields move by the same delta (successor = predecessor's new date + lag), transitively.
  Only the top-level save shifts (`pg_trigger_depth() = 1`); entry/in_review rows only;
  a blocked (approved/voided) successor stops its subtree.
- **Critical path.** `record_critical_path(register, site)` returns the longest chain by
  date span (last date minus first date) with the chain and the total days.

## Known limitations

- The shift updates successor data in place without bumping the API `version` column
  (same as other trigger-side data writes); the stored version stays the last API
  version, so a later API patch with that version still matches.
- A diamond (one record reachable by two paths with different lags) shifts by the
  shallowest path's date.
- The Related panel does not render link types yet — it reads `record_related()`; the
  typed view (`record_related_typed()`) is the next web slice.
