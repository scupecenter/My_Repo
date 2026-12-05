# Link rule action: notice only (contract 0.15.4082)
Status: built in this PR (links review gap 13, remaining part), stacked on the state-event rule (`link-rule-state-event.md`, 3906). Additive. No new table, column, role, policy, permission key or row trigger. Off by default.

## What
- A draft rule takes `params.notice_only = true`. When its event happens (the linked record is approved, or moves to the chosen state) the rule does NOT open a draft. It sends one in-app notice (the existing notify pipeline) to the entry holders of the register that holds the link (same region rules as the draft rule), with a link to the source record, in English and Arabic.
- It creates nothing and changes nothing: no draft, no record, no field.
- Journal: the same `link_trigger_proposals` row as a draft rule, status `applied`, no new record. So the once-per-rule-and-record guard, the daily cap, the chain depth guard and the isolated failure (audited, never blocking the approval or the move) all apply unchanged.
- Save: `link_rule_save` (re-created in place, same signature) accepts `notice_only` (boolean). With it, `record_type` and `map` are refused. A notice rule is skipped by the loop check, since it creates no record.
- Dry run: shows `notice_only`; writes nothing.
- Screen: Settings > Alerts > Link triggers, a "notice only" checkbox in the rule form (EN and AR). Adding a rule still starts it switched off.

## Reuse
The 3905/3906 table, screen, journal, guards and save door; `notify` (1097); `reg_entry_holders`. `link_rule_open_drafts`, `link_rule_state_event`, `link_rule_save` and `link_rule_preview` are patched in place from their live text (idempotent; the migration fails loudly if a marker is missing). New function `link_rule_notice(trigger, record)`, EXECUTE to pmis_definer only.

## Not covered
- Upload required: see the last section (4083).
- A rule is either a notice or a draft, not both.
- Records already in the state when the rule is switched on get no notice (it acts on events).

## Tests
API DB test in `apps/api/test/link-triggers.test.ts` (off by default, no draft, one journal row, refusals); web test in `LinkTriggers.test.tsx`.

## Upload required (migration 4083, same PR)
- `params.upload_required = true` on a draft rule: the draft opens as usual, then the entry holders get one notice (EN/AR, link to the draft) naming the mandatory documents it still lacks. The documents are the draft's Document Library slots (Q131); the existing submit gate (`mandatory_slots_missing`) already refuses to move the draft out of Data Entry until they are uploaded. No new upload mechanism, no new table.
- Save refuses it with `notice_only` (it needs a draft) and refuses it when the Library places no mandatory managed document on the draft's register. Off by default like every rule.
- A failure of the notice is swallowed; the draft and the approval are never blocked. New function `link_rule_upload_notice(trigger, draft)`, EXECUTE to pmis_definer only. The four rule functions are patched in place (idempotent, loud on a missing marker).
- Not covered: documents on the approved source record (its upload door is the record's Data Entry holder only), so the requirement is on the new draft.
