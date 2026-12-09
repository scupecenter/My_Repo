# FINAL-S5 part 3: approval limits per role and amount (draft spec, nothing built)

Status (checked against main 2026-12-09): 0 of 6 points executed, 6 open.

## Open points (checked 2026-12-09 against main 554222c87aaa)

- 1 Setting approvals.limits (role, level, currency, max_amount): not in code; carrier #1480 open
- 2 Approve refused 409 approval_limit_exceeded above the limit: not in code
- 3 Enforcement in the database approve function; admin override flagged: not in code
- 4 UI Settings > Approvals > Limits; refusal reason on approve button: not in code
- 5 Currency rule: other currency refused until a row exists: not in code
- 6 Tests (no row, below, equal, above, role, delegate, batch, override, EN/AR): not in code


Carrier check (2026-12-04, against main and open PR heads): part 3 (migration 1420) is open in #1480; migration 1021 (payment terms) is open in #1058; neither is on main. A related approval-limits table (migration 3820) is open in #979.

## What exists today
- Approval is by levels: a register has `approval_levels` (1..3, from its Matrix row), a record has `current_level` and `state` (`entry`, `in_review`, `in_approval`, `approved`, `voided`); transitions `submit`, `review`, `approve`, `reject` (`registers.service.ts`, `POST /registers/:key/records/:id/approve`). Who may act at a level comes from the Matrix (L1/L2/L3 per row) and delegations. There is no amount in that decision today.
- Amounts are plain record fields (`data ->> 'amount'` on invoices, advances, orders). The Finance hub reads them under `fin_amounts_visible()`.
- S5 part 1 (#1056, migration 1020): the aging bands are a list in the guarded setting `ui.features`, section `finance_hub`. S5 part 2 (#1058, migration 1021): `procurement.payment_terms_days` fills the invoice due date. Neither touches approval. Reused here: the guarded-setting pattern (validate function patched in place, edit with reason and If-Match, audit by the database), as also used by `imports.duplicate_rows` and `imports.upload_policy`.
- No table or setting of approval limits exists (searched code, schema and docs).

## Proposal
1. Setting `approvals.limits` (guarded setting, same pattern as `imports.duplicate_rows`): a list of rows `{ register_key, role_code, level, currency, max_amount }`. Amount field per register is read from a fixed field name per register, listed in the setting (`amount_field`), so no register code changes. Read by every signed-in user (so the screen can explain a refusal); edited by a System Admin or an `settings` edit delegate, with a reason and If-Match.
2. Rule (the only behaviour change): when a record is approved at level N, and a limit row exists for its register, the approver's role and level N, and the record's amount is above `max_amount`, the approve is refused with a 409 `approval_limit_exceeded` (amount, limit and the next level that may approve it). No row means no limit, so nothing changes until rows are saved. The record stays at its level; it can be approved by a holder of a higher limit or a higher level, or escalated through the existing transfer action.
3. Enforcement in the database approve function (same place as the level check), so the API, batch approve and the historical load path cannot skip it. The System Admin override (historical direct approve) keeps working and is flagged in the audit row with the limit it bypassed.
4. UI: Settings > Approvals > Limits (table with add and remove, EN/AR). The approve button shows the limit and the reason when refused. Reports: the Finance hub card "waiting above limit" is optional and left out of the first cut.
5. Currency: a record in another currency than the limit row is not compared and is refused with a clear error until a row for that currency exists (to confirm below).
6. Tests: no row, no change; amount below, equal to, above the limit at each level; another role unaffected; delegate acting for a role uses the delegator's role (to confirm); batch approve; admin override flagged; refusal text EN/AR.

## What this changes in permissions (for the owner's review)
It adds a new refusal condition on approve for the roles and registers named in the setting. It grants nothing and removes no existing right. It touches the approval function, so it needs the owner's explicit yes on the rule in point 2 before code. Row-level security and the Matrix are not changed.

## Not covered
No change to the Matrix, levels or delegations. No budget or spending limits across a period. No amounts shown to a user who cannot see them (`fin_amounts_visible()` stays the rule; the refusal message to such a user omits the amount).

## Open questions for the owner
1. Which registers and which amount field first (invoices, advances, orders)?
2. Is the limit per role and level, or per role only?
3. When a delegate approves, whose limit applies, the delegate's or the delegator's?
4. One currency, or a limit per currency?
5. Should an over-limit record go automatically to the next level, or only refuse and wait?

Connections to update when built: migration (guard function and approve function patched in place), openapi, relations map, HANDOVER, EN/AR keys, tests, `docs/ops` note, changelog fragment, data reset plan (setting is KEEP config).
