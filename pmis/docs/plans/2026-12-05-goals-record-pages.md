# Goals / OKR linkage + record-as-rich-page (I-7) — plan

Date: 2026-12-05. Migration: 4245. Review: registers best-practice review §5.7 items 23, 26 / §6.5 I-7.
Status: built (this PR: data + doors). The Goals web UI is a follow-up slice reading
`goal_tree()` / `goal_health()`; the record drawer reads `record_page_get()` / `record_page_save()`.

## Decision

- **Goals / OKR (Asana pattern).** `goals` (owner, period `YYYY` or `YYYY-Qn`, optional
  parent, draft/active/closed) + `goal_key_results` (count/sum/avg/pct, target, current
  recomputed from a source register by `goal_key_result_refresh()` — never typed by hand)
  + `goal_links` (project/task/record). `goal_health()` is the weighted key-result
  progress (on_track ≥ 70%, at_risk ≥ 40%, else off_track); `goal_tree()` returns the
  hierarchy. A goal is created or edited by an admin or by its owner, with a reason and
  an audit entry. This is the company OKR layer — it sits above the settings-based
  numeric dashboard targets (`goals.service.ts`), it does not replace them.
- **Record-as-rich-page (Notion pattern).** `record_pages`: one free-form page per record
  (blocks: heading, paragraph, checklist, image, embed, divider; at most 200 blocks),
  versioned. Written by an entry holder or an admin; read by anyone who may read the
  record. This is the record's own page — it is not the FT-08 wiki (shared pages) and
  not FT-09 rich docs (documents), which are separate items.

## Known limitations

- `goal_key_result_refresh()` is called on demand (by the job or the UI); a key result
  does not update the moment a record changes. `pct` is the share of the register's
  current non-voided records matching the filter.
- A page version only counts saves (no conflict check); the drawer saves the whole page
  at once, so the last save wins.
- No trigger added; no grant, role or permission key changes. Reset: goals tables are
  configuration ('keep'); a record's page is kept only when the record is kept ('mixed').
