# 2026-12-12 — Paste-names extensions (C5-16, migration 10563)

- A pasted multi-column table is reduced to one column before parsing: the first
  column by default, with a notice naming how many columns were found, and the preview
  may pick another column. The 500-name limit stays.
- Pasted lists can be saved as templates (per person, at most 20, at most 500 names
  each) and loaded back in the IntakeReview preview; the store is independent of the
  record templates.
