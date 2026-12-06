# Link rule: open a draft when a linked record is approved (contract 0.15.3905)
Status: built in this PR (Q7). Additive. No new table, role, RLS policy, permission key or row trigger. Off by default: no rule exists until a System Admin adds one, and a new rule starts switched off.

## Why
Link triggers (0629) only propose a new version of a linked record. A trigger had no way to start the next piece of work. This second kind opens a draft in another register when a linked record is approved.

## Reuse
- The table `link_triggers` (declared link, switch, reason, audit, dry run), the Settings screen `Settings > Alerts > Link triggers` and its API (`settings/link-triggers`).
- The journal `link_trigger_proposals` (unique per rule and source version) is the idempotency record. Its rows for this kind are hidden from the proposals list.
- `fa_new_draft`, the one door that opens an entry draft (record, first step, audit, notice to the entry holders of the register).
- The existing approval trigger `zz_reg_link_fills` on `register_records` (function `reg_link_fills_apply`) hosts the call, patched in place from its live text. The row-trigger budget (`docs/ops/trigger-budget.json`, register_records 49 of 50) does not change.

## What
- Columns on `link_triggers`: `action_kind` (`propose_change` default, or `open_draft`), `event_kind` (`approved`), `params` (`record_type`, `map` of up to 20 pairs, `daily_cap` 1 to 200, default 50). `source_field` and `target_field` are nullable, required by a CHECK for `propose_change`. One `open_draft` rule per link.
- The rule sits on a declared active link of register D that points to register S. When a current record of S becomes approved, one entry draft opens in D, in the same site and region, with the link field set to the approved record and the mapped fields copied (only non-empty values; text, number, date or yes_no pairs of the same type, the target not derived and not the link).
- Save: `link_rule_save` (System Admin, reason of 3 characters, audit row `link_rule_create` or `link_rule_update`), `POST` and `PUT /settings/link-triggers/rules`.
- Dry run: `POST /settings/link-triggers/{id}/preview` answers today's count against the cap and a sample of the latest approved records with the data a draft would carry. It writes nothing.

## Guards (no loops, no spike, no regression)
- Entry drafts only. The rule never submits, approves, edits or deletes anything.
- Once per rule and record: the journal row is unique per rule and version and is also checked per record (a later version of the same record opens nothing).
- Static loop check at save: a rule is refused (422 `loop`) if S equals D or if D already leads back to S through other draft rules.
- Chain depth 3: a record that was itself opened by a chain of three rules opens nothing.
- Daily cap per rule (default 50, at most 200) and at most 5 enabled rules per approved register. One approval opens at most 5 drafts.
- Zero cost when no rule is on: one EXISTS in the approval trigger. The work happens only in the approving transaction, for that one record.
- Any failure inside a rule rolls back that rule's draft, writes one audit row `link_rule_failed` and never blocks the approval.
- Rollback per rule: switch it off. Drafts already opened stay ordinary entries (hide, never delete).

## Not covered
- Records approved before a rule is switched on are not opened (it acts on approvals).
- A draft register that is site-scoped needs a site on the approved record; a global approved record opens nothing there.
- Fields of other types (lists, users, links) are not mapped. The back link and the mapped fields are not validated against the draft register's own required fields; the entry holder completes the draft as usual.
- Only the event `approved` exists here. Other events come with their own PR.

## Registers adjusted
None. Grants: EXECUTE on the new functions to pmis_definer; `link_rule_save` and `link_rule_preview` also to pmis_app (the convention of 0629).
