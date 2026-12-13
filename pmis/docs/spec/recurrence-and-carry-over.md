# "Recurrence of" relation and carry-over of meeting actions (spec only, item 29)

Status: built as a draft PR (migration 6021, contract 0.15.6021). Part 2 runs on the child list `action_items_list` (column `carried_from`), not the old `meeting_actions` table. Waiting for the owner's yes on the new columns and on the EXECUTE grant of `meeting_carry_actions` (not given in the migration). Migration numbers from a fresh scan of all open PRs at build time (next free above 1474 today).

## 1. "Recurrence of" (schedule drafts)
- Problem: a draft made by a recurring schedule has no link to the draft made last time, so nobody can see the series.
- New column: `register_records.recurrence_of_entity_id uuid NULL` (the entity of the previous draft of the same schedule). No foreign key (entity_id is not unique across versions), no check, no default. Index `(recurrence_of_entity_id) WHERE recurrence_of_entity_id IS NOT NULL`.
- Written only by `pm_schedule_mark_generated` (already granted, SECURITY DEFINER, replaced in place): it sets the column on the new record from the schedule's `last_record_id` entity before it moves `last_record_id` on. No other writer, no API field to set it, no new RLS (the existing record policies apply to the column).
- Read: the record read model returns `recurrence_of` (the previous record id and its state, only if the caller may read it); the record page shows "Recurrence of" with a link, the register list can filter on it. Display only.
- Grants: none new. Rollout: applies to drafts made after the migration, by the button or the timer; earlier drafts have no link. Off by default is not applicable (a link, no behaviour); the chip is hidden when empty.

## 2. Carry-over of meeting actions
- Problem: open actions of a meeting do not follow to the next meeting.
- New column: `meeting_actions.carried_from_id uuid NULL REFERENCES meeting_actions(id) ON DELETE SET NULL`.
- Switch: setting `meetings.carry_over` {enabled}, OFF by default, edited in Settings > Meetings (existing section) by a new settings function `admin_save_meeting_carry_over(boolean,text,integer)` plus reader `meeting_carry_over_json()`; reason, If-Match, audit.
- Action: "Carry open actions" button on a new meeting (meetings edit right): copies the open actions of the previous meeting in the same series (same title and region) as new open actions with `carried_from_id` set; the old ones keep their status and show "carried to". One call, idempotent (an action is carried once). Done through a definer function `meeting_carry_actions(p_meeting uuid)` that checks the caller's meetings edit right and region.
- Grants (EXECUTE to pmis_app): `admin_save_meeting_carry_over(boolean,text,integer)`, `meeting_carry_over_json()` (settings door, standing 17:06:09 rule) and `meeting_carry_actions(uuid)` (a write function used by a normal screen, NOT a settings function: needs the owner's own yes before it is granted).
- Excluded: automatic carrying, carrying done or cancelled actions, changing owners or due dates.
- Rollout: applies to meetings once a System Admin turns the switch on; does not apply to existing actions; off by default.
