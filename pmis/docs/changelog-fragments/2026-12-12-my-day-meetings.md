# 2026-12-12 — Today's meetings box in "My Day" (C5-13, migration 10560)

- The seventh "My Day" box lists today's meetings from the meetings register
  (organiser or attendee), with the meeting happening now flagged first.
- `GET /me/day/meetings`; `ui.features` section `my_day` gains `meetings_box`
  (default on) and `meetings_limit` (default 8, 1–24) in Settings > Screens > Interface.
