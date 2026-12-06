# Link rule event: the linked record moves to a state (contract 0.15.3906)
Status: built in this PR (Q6), stacked on Q7 (`link-rule-open-draft.md`, 3905). Additive. No new table, column, role, policy, permission key or row trigger. Off by default.

## What
- `link_triggers.event_kind` accepts `target_state_changed` next to `approved`. `params.to_state` names the state: `entry` (returned for correction), `in_review`, `in_approval` or `voided`. For approval use the event `approved` (3905).
- Action: the same as 3905. When a record of the linked register moves to that state, one entry draft opens in the register that holds the link, with the back link and the mapped fields. Never submitted or approved; the entry holders are notified.
- Save: `link_rule_save` (re-created, same signature) takes `event_kind` and `to_state` in `params`; `POST` and `PUT /settings/link-triggers/rules`. A state event without a state, or `approved` as state, is refused (422).
- Dry run: samples the records now in that state with the data a draft would carry; writes nothing.

## Reuse and host
The Q7 table, screen, journal, `fa_new_draft`, guards and save door. The call `link_rule_state_event(record, old state)` is added in place to `doc_record_state_moved`, the existing generic AFTER UPDATE OF state trigger on `register_records` (WHEN the state changes). The row-trigger budget (register_records 49 of 50) does not change. With no rule on, the cost is one EXISTS.

## Guards (same as 3905)
Entry drafts only; once per rule and record (a record that moves to the state again opens nothing); daily cap per rule (default 50, max 200); chain depth 3; at most 5 enabled rules per register; static loop check at save; its own block, so a failure rolls back its draft, writes one `link_rule_failed` audit row and never blocks the change of state. Rollback: switch the rule off.

## Not covered
- A link has one draft rule, so one event: approved or a state.
- Records already in the state when the rule is switched on are not opened (it acts on moves).
- The state `approved` is the other event; moves between other states than the chosen one open nothing.
- Upload-required needs no new mechanism (chain design, section 4c): the draft a rule opens carries the mandatory document slots of its document types and placements, the same as a draft made by hand, so the rule only has to open the draft. Which documents are mandatory stays a configuration of document types. No gate on any approval is added.

## Notice only (same PR)
- `params.notice_only: true` (boolean, default false, both events, `link_rule_save` refuses anything else). The event opens no draft. The entry holders of the register that holds the link get one in-app notice (`reg_entry_holders`), and one journal row (`link_trigger_proposals`, no new record) keeps once per rule and record and counts toward the daily cap.
- No new table, column, role, policy, permission key or grant. Off by default like every rule; the preview reports `notice_only`. Rollback: switch the rule off.

## Require upload (migration 4100, contract 0.15.4100)
- `params.require_upload` (string, optional, default absent = off, no behaviour change; both events, `link_rule_save` refuses anything else): the code of a published, mandatory library document type placed on the register the rule opens (and its record type when set). The draft the rule opens then carries that document as a mandatory slot, so the existing submit gate refuses the submit until the file is uploaded. A slot the draft has already is left as it is.
- Settings: it is a param of the link rule, saved with the rule through the link-rule save (same route and audit as `notice_only`).
- No new table, column, role, policy, permission key or grant; one definer function `link_rule_require_upload(trigger, draft)` (EXECUTE for the definer only). Rollback: clear the setting or switch the rule off.
