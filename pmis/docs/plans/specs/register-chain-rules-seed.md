# Seed the first OFF by default on-approval chain rule (G5, migration 8040)

## Covered
- The gap (full-automation review G5; carrier #2694, migration 4116, REG-PROP-8): the chain engine ships OFF — no rule seeded, new rules default inactive — so on approval nothing opens in another register. This seeds the first OFF by default rule: issues -> risks. When an issue is finally approved, one prefilled risks draft (entry, never an approved record) opens: risk_statement <- root_cause, mitigation_action <- corrective_action. One draft per source record and rule (register_chain_log is the idempotency key and the evidence); a failing rule never blocks the approval (register_chain_error audit, 4116).
- The pair and the prefill are the ones the 4116 test exercises end-to-end (issues approved -> risks draft). Prefill uses only non-derived fields of the same type, so the seeded rule is exactly what the Settings door (GET/PUT /settings/chain-rules, admin_save_register_chain_rules) accepts and lists. risk_id is left for the draft owner: it is a required risks field and drafts are entry by design.
- Dependency: applies after #2694 (4116) merges. The INSERT is guarded on register_chain_rules existing, so on a branch without 4116 it is a no-op; in migration order (4116 < 8040) it seeds. Idempotent (ON CONFLICT DO NOTHING); an owner-edited row is never overwritten.

## Excluded
- No other chain is seeded here. Quality (NCR) -> readiness_handover is NOT seeded: readiness_handover is one-per-site (unique index register_records_one_per_site_catalog_idx), so the chain insert would fail whenever a readiness record already exists for the site and only log register_chain_error; and the same-type non-derived prefill overlap is a single remark/na_reason field. Warehouse (PL/OPEN receipt) -> invoices is NOT seeded: no verified same-type field overlap was established (invoice_no/amount have no warehouse counterpart in the seeded fields), and "receipt posted to invoice match" needs the owner's field mapping. Acceptance -> handover is NOT seeded: there is no 'acceptance' register key in the repo; HOTO lives in the readiness_handover/TE flow and the pair needs the owner's decision. Each of these is an owner decision for the Settings door, not a guess in a migration.
- No change to the engine, the default (new rules still default inactive), the Settings screen (still the follow-up from #2694), grants, roles or permissions; no deployment.

## Connections checked
- Migration 4116 (register_chain_rules / register_chain_log, the folded trigger reg_link_fills_apply, admin_save_register_chain_rules validation: same-type, non-derived, active fields; the data-reset KEEP patch); register catalog 0024 (issues/risks enabled, fields, types, derived flags); issue-number trigger 0168 (issue_no is derived, so it is NOT used as a prefill source — the door would refuse it); the 4116 test (chain-rules.test.ts) for the approval-flow shape reused by chain-rules-seed.test.ts; CI migration-mirror check (prisma migration and db/sql mirror must be byte-identical, migrations 1291 and up).

## Docs
- Changelog fragment `2026-12-05-register-chain-rules-seed.md`; contract bullet 0.15.4116 (unchanged — the seed activates a rule under it).

## Registers adjusted
- None directly. The seeded rule names issues -> risks.

## Rollout
- Migration 8040 with its byte-identical db/sql mirror, additive and idempotent; OFF by default on apply (after 4116). Not run locally; CI is the first run. On this PR's head the seed is a guarded no-op until #2694 merges; after #2694 merges, rebase and CI must show chain-rules-seed.test.ts exercising the seeded rule before this merges.
