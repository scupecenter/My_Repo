# GR-10 part 4: who reviews a lesson

Status: built (migration 7112). Owner approved on 2026-12-04 (voice, 12:26) with the limit: additive only, no roles, permission keys or auth changes. Parent spec: `gr10-lessons-loop.md` (PR #2821); part 1 is 7110, part 3 is 7111.

Decision 10 of 11: "categories and who reviews come from Settings". Categories already come from the LessonCategory list (Settings > Lists).

- New optional field `lessons_learned.reviewer_user_id`, existing `user` field type (checks only that the user exists). It names the person the lesson is put to for review.
- Information only. It grants no right: view, edit, approve and region visibility stay with the register's two approval levels, the Matrix and the region rule (0184). No role, permission key, grant or sign-in change.
- From Settings: the existing Register columns screen shows, hides, requires and sets the default of the column, like any other.
- Reuse: `register_fields`, the `user` picker, `tpl_sync_all` for the upload/download template.
- Not built: a per-category default reviewer (needs a new table or rules key); the column default covers one default for all categories.
