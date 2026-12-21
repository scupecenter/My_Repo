# 2026-12-12 — Metrics writing is tables-first; #3913 merges before #3874 (architecture priority 2)
**Fixed**
- Binding merge order: #3913 (dictionary tables, migration 9645) merges BEFORE #3874
  (migration 9649). Merging #3874 first would let the setting copy overwrite table
  definitions and lose admin edits made against the tables.
- `admin_set_pmo_metric` / `admin_delete_pmo_metric` now write the dictionary tables
  first and regenerate the `pmo.metrics_dictionary` setting from them as a mirror, in
  the same transaction. The former setting-first write plus copy-back sync is gone;
  `pmo_dictionary_sync_from_setting` keeps its name but regenerates the mirror from
  the tables. Schedule validation reads the dictionary through the same table-backed
  doors. Without 9645 the setting remains the standalone fallback.
