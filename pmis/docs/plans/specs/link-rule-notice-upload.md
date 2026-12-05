# Link rule actions: notice-only and require-upload (contract 0.15.3907)
Status: built in this PR (REG-NEW-TRIG-CHAIN). Stacked on Q7 (`link-rule-open-draft.md`, 3905) and Q6 (`link-rule-state-event.md`, 3906). Additive. No new table, column, role, RLS policy, permission key or row trigger. Off by default: no rule exists until a System Admin adds one, and a new rule starts switched off.

## Why
The chain design of the link rules has three actions. 3905/3906 built the draft action; the notice-only and upload-required actions were named as still not built. This adds them on the same table, screen, door and guards.

## What
- `link_triggers.action_kind` accepts `notice` and `require_upload` next to `propose_change` and `open_draft` (its CHECK is re-created; the fields-by-action CHECK treats the new kinds like `open_draft`: no `source_field` or `target_field`). The kind is chosen at save (`params.action_kind`, `open_draft` default) and never changes on update.
- `notice` (notice-only): on the event (approval, or a move to the chosen state), the entry holders of the register that holds the link are told: one in_app notice each (at most 20), naming the record that fired and the link, deep-linked to that record. No draft, no record written. `record_type` and `map` stay empty (422 when given). Once per rule and record, daily cap (default 50, at most 200): the journal row of a notice counts against the cap and is the once-only record.
- `require_upload`: the same entry draft as `open_draft` (back link, mapped fields, the entry holders are told as for any new draft), but the draft cannot leave `entry` until a file is uploaded to its own documents: `p5_record_rules` (the house submit validation of 0056, patched in place, anchored, idempotent) answers `validation_failed` with `upload_required` while the record has no current file. The requirement is a property of the opened draft (the journal names the rule): switching the rule off later does not unlock it.
- One draft rule per link now spans `open_draft` and `require_upload` (the partial unique index is re-created); a notice rule has its own one-per-link index, so a link can carry a notice rule and one draft rule.
- The loop check and the chain depth count both draft kinds; the 5-enabled-rules limit per linked register counts the three kinds.
- `link_rule_preview` (the dry run) answers the kind, the cap, today's count and a sample (for a notice rule: the records that would be told, no draft data). `GET /settings/link-triggers` adds `notices_today` per trigger. The journal rows of the three kinds stay off the proposals list.
- Settings > Alerts > Link triggers: an action picker on the rule form (the type and map pickers hide for a notice rule), the list shows notice rules with their own text and the upload note on the drafts that need one (EN/AR).

## Guards (same as 3905/3906)
Entry drafts only; once per rule and record; daily cap per rule (default 50, at most 200); chain depth 3; at most 5 enabled rules per linked register; a save that would close a loop of registers is refused (422 `loop`); every action runs in its own block, so a failure rolls its own work back, writes one `link_rule_failed` audit row and never blocks the approval or the change of state; zero cost with no rule on (one EXISTS in each host). Rollback per rule: switch it off. Notices already sent stay sent; drafts already opened stay ordinary entries.

## Not covered
- A notice has no custom text (the record and the link are named) and no other recipients than the entry holders of the register that holds the link.
- The upload requirement is any current file of the record's documents, not a named document type.
- The two events stay as they are (`approved`, `target_state_changed`); no new event.

## Registers adjusted
None. No new functions: the changed doors are re-created (grants by convention: EXECUTE to pmis_definer; `link_rule_save` and `link_rule_preview` also to pmis_app).
