# "Recurrence of" relation and carry-over of meeting actions (item 29; migration 1487, contract 0.15.1487)

Status: built (draft PR). Owner approval: Ahmed's voice note 2026-12-01 19:03:14 (all 9 DB decisions, relayed by Main 19:03:35). Main 19:16:44 approved the smaller shape below: the carry link lives inside the action item, no column on `meeting_actions` (that table has no writer in the app; real actions are the child list `action_items_list` of the Meetings register).

## 1. "Recurrence of" (schedule drafts)
- Column `register_records.recurrence_of_entity_id uuid NULL` (the entity of the previous draft of the same schedule), partial index. No foreign key, check or default.
- Written only by `pm_schedule_mark_generated` (patched in place, once-only guard): when a draft is marked generated, the new record gets the entity of the schedule's `last_record_id`. A skipped run (NULL record) writes nothing. No API field sets it.
- Read: `RegisterRecord.recurrence_of` (`{id, state, register_key}` or null) on the single-record read, only when the caller may read the previous record (row security applies). The record page shows "Recurrence of the previous draft" with a link. Display only.
- Applies to drafts made after the migration. Earlier drafts have no link.

## 2. Carry-over of open meeting actions
- Child list `action_items_list` gets the optional text column `carried_from` (the id of the action it was carried from). Existing actions keep their data.
- Setting `meetings.carry_over` {enabled}, OFF by default, in Settings > Registers > Columns (existing section), EN and AR, with a hover hint. Reader `meeting_carry_over_json()`, writer `admin_save_meeting_carry_over(boolean,text,integer)` (admin.settings edit, reason, If-Match, audit `meeting_carry_over_update`).
- Action `meeting_carry_actions(record)` / `POST /meeting-carry-over/{id}/carry`: on a meeting in entry, copies the open actions (no closed date) of the previous meeting (latest earlier, same title and region, not voided) as new actions with `carried_from`. An action already carried anywhere is skipped, so a second call carries nothing. Description, owner, due date and status are copied. The write is the normal entry save (`reg_save_record`), so the caller needs the same rights as to edit the meeting. Audit `meeting_carry_actions`.
- Differences from the first spec (disclosed): no `carried_to` marker. The previous meeting is usually approved, and an approved record is not edited, so the "carried" state of an old action is found by looking for a `carried_from` that points at it. No change to old records.
- Excluded: automatic carrying, carrying closed or cancelled actions, changing owners or due dates, task, issue or risk links (the carried action has none; the person adds them).
- Grants (EXECUTE to pmis_app): `meeting_carry_over_json()`, `admin_save_meeting_carry_over(boolean,text,integer)` (settings door, standing rule) and `meeting_carry_actions(uuid)` (write function used by a normal screen, approved by Ahmed's own voice note 19:03:14).
- Rollout: applies to meetings once a System Admin turns the switch on; does not apply to existing actions or to approved meetings; off by default.
