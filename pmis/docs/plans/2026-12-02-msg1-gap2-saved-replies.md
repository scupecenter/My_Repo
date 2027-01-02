# MSG-1 GAP-2: personal saved replies

Stacked on M1 (#1916, branch `m1-open-messaging`). Migration 2894 (prisma dir and db/sql file carry the same number).

HOLD: one new table with RLS - `message_saved_replies` (own rows only; writes only through the doors). No permission key, role or grant.

## What it does
A personal list of saved replies. In the composer of Connect > Chat the sender opens "Saved replies", names and saves the current draft, inserts a saved reply into the draft with one click, and deletes one. At most 50 per person. A saved reply belongs to the person who wrote it and only that person ever sees it - the shape of personal labels (0.15.620).

## How
- Table `message_saved_replies` (id, user_id, title 1..80, body 1..2000, timestamps), RLS: own rows; the application role writes only through the doors.
- Doors `msg_saved_reply_list()`, `msg_saved_reply_save(p_id, p_title, p_body)` (NULL id creates; an id that is not mine answers NULL, the API turns it into 404) and `msg_saved_reply_delete(p_id)` (false when nothing of mine matched), granted to pmis_app like every msg_* door.
- API: `GET`/`POST /messages/saved-replies`, `PUT`/`DELETE /messages/saved-replies/{reply_id}` (contract 0.15.2894).
- Web: the "Saved replies" bar in the reply composer (list, insert, save draft, delete); the mock keeps the replies per user.

## Tests
db-security `tests/db-security/cases/MSG2_saved_replies.sql` (Carol never sees Alice's row, no direct write, the doors refuse another person's row, own edit works; fixture `SR_ALICE`). Web test: save, insert into the draft, delete. CI runs both.
