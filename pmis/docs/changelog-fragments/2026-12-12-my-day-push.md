# 2026-12-12 — Push notifications specific to "My Day" (C5-15, migration 10562)

- `GET`/`PUT /me/push/my-day`: one switch per My Day box (late, due today, awaiting
  approval, mentions), all off by default; a push opens the My Day page. Quiet hours
  follow the personal do-not-disturb. The sender shares the push cursor with the main
  sender, so a browser is never pushed twice.
