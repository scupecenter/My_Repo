# Unification guards (decision 520)

The anti-duplication guardrails of decision 520 now run on every pull
request inside the mandatory RLS coverage job: no new raw SQL outside
db/engines and no new direct PMO-to-DbService import (the architecture
ratchet previously ran only on main/nightly), no new decisions/proposals
table outside steering_*, no new rule-engine file, table component or
outbound channel adapter outside its single owner, no new admin_set_*
write door or settings page outside the schema-driven settings engine,
and every pmo* folder assigned to exactly one of the four PMO facades
(planning, governance, risk, reporting). Baselines in
pmis/tools/checks/unification-baseline.json are shrink-only. The three
raw-SQL files that had drifted past the architecture baseline
(client-errors, api-perf, state-kind-colours) now go through the one
DbCallService door.
