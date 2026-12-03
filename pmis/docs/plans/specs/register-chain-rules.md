# On-approval chain rules (REG-PROP-8)

## Covered
- The gap (triggers review C.2, automation review item 8): on approval, work in another register does not open by itself (NCR closed to readiness, acceptance approved to handover, receipt posted to invoice match). The generic engine: a Settings rule says "when a record of this register gets its final approval, open one prefilled draft (entry, never an approved record) in that register" (register_chain_rules; prefill is {target field: source field}). One draft per source record and rule (register_chain_log is the idempotency key and the evidence). The action is folded into the existing approval trigger reg_link_fills_apply (0772) per the trigger budget; a failing rule never blocks the approval (register_chain_error audit). The draft goes through the same lower-level path as the official create (reg_clean_data + reg_merge_data + reg_step + reg_audit), by the approver. Doors: GET/PUT /settings/chain-rules (reason, If-Match, audited), same shape as the link fills.

## Excluded
- No rule is seeded and new rules default to inactive (shipped OFF): nothing fires until the owner switches a rule on. The Settings screen for the rules is the follow-up; the API is the door until then. No grant, role or permission change; no deployment.

## Connections checked
- The 0772 fill engine (host trigger, audit lines, Settings doors) and its tests; the trigger budget (1369: fold, never add a record trigger); the official create path of 0018 (reg_clean_data / reg_merge_data / reg_step / reg_snap / reg_audit); the 0152 data-reset classification (rules KEEP, the log cascades with its record); the loop argument of the triggers review (drafts start in entry, so a chain cannot fire itself: only approvals fire rules, and an approved record is never edited).

## Docs
- Changelog fragment `2026-12-04-register-chain-rules.md`; HANDOVER row; contract bullet 0.15.4116 and the new paths and schemas.

## Registers adjusted
- None directly. Rules name any two enabled registers.

## Rollout
- Migration 4116 with its byte-identical db/sql mirror, additive and idempotent; OFF until a rule is switched on. Not run locally; CI is the first run.
