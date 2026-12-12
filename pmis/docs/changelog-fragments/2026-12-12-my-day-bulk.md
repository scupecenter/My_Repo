# 2026-12-12 — Bulk actions from inside "My Day" (C5-14, migration 10561)

- `POST /me/day/bulk`: mark notifications read or snooze them from the mentions and
  followed boxes, with one audit row per call; approve and start stay in their full
  screens. Late and due-today tasks postpone through the per-item planned-date edit.
- `ui.features` section `my_day` gains `bulk_max_items` (default 50, 1–200).
