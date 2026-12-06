# U-20: one "who holds it now, and who acts for them" answer

Scope: complete, safest, nothing lost, full Settings. Read only; no table, no policy, no permission key.

## What it is
- `holder_of(p_kind text, p_ref uuid)` (migration 4386, mirrored in `db/sql`), SECURITY DEFINER STABLE. EXECUTE to pmis_definer and pmis_app, revoked from PUBLIC.
- `GET /holders/{kind}/{ref}` (contract 0.15.4386, `getHolder`).
- Kinds: `task` (holder from rsn_task_on, the one that the reassignment alerts already use), `register_record` (ball_in_court_user_id), `daily_plan` (claimed_by, the region claim).
- Result: holder, state (`claimed`, `eligible`, `open`), available (false when absent today or the account is suspended, disabled or deleted), why, and the cover.
- Cover: when the holder is not available, the person of the holder's oldest effective delegation to one user (deleg_effective, active account). No delegation means cover_id null, shown as such.
- Region: the thing's region is checked with app_region_check; outside it the function and the endpoint answer nothing (404).

## Not in this step
- The approver stand-in prompt (spec-approver-standin-prompt) has no store yet, so it is not a cover source. When it lands it adds one `cover_why`.
- Wiring the answer into the inbox, the dashboard bottleneck card, reminders and escalations: each caller switches to `holder_of` in its own change, so a behaviour change is reviewed there. This step gives them one shared answer and one test.
- Claim and release stay on their own doors (wf_claim, reg_claim_record, dp_plan_claim).
