# Operational Readiness, Hypercare and SLA (migration 999728)

One gate over the same Site Hub sites and registers — no parallel
dashboard, no copied records, `project_id` never changes. This is the
readiness + SLA + indicators slice of the approved O&M plan; custody,
batch handover and KPI reporting live in their sibling carriers.

## Gate

`POST /om/readiness/assessments` records one assessment per
(site, discipline `CW|TE|POWER|FIBER|FULL_SITE`, trigger
`PAC|HOTO|FAC|LEGACY_HOTO_BACKFILL`) with explicit criteria
(`blocker|conditional|cosmetic`, `pass|fail|na`):

- A blocker failure is **NO_GO**.
- A conditional failure without an owner and a due date is **NO_GO**;
  with both it is **CONDITIONAL_GO**.
- A score below `om.readiness.min_score_pct` is **NO_GO**.
- An approved waiver with a reason counts as pass; an unapproved or
  reason-less waiver does not.
- Score = `100 * passed / (passed + failed)`, `na` excluded, NULL when
  no criterion was judged.

## Hypercare

A GO or CONDITIONAL_GO at PAC/HOTO opens a Hypercare window
(`hypercare_days`, default 30) with SLA targets tightened by
`hypercare_sla_factor` (default 0.5). `POST /om/readiness/hypercare/exit`
exits only when `critical_open <= exit_max_critical_open` and measured
uptime is at/above `exit_min_uptime_pct`; otherwise the window is
extended by another Hypercare period — never silently closed.

## SLA clock

`POST /om/sla/measurements` records one clock per fault/ticket
reference. Response = `first_ack - opened`; resolution =
`restored - opened - approved paused minutes`. Targets per priority
P1–P4 live in Settings `om.readiness.sla_policies`; open past target is
BREACHED. The same arithmetic is pinned in
`apps/api/src/om/om-readiness.rules.ts`.

## Indicators

`GET /om/readiness/indicators?region_id&from&to` reads
`om_readiness_json`: assessments, GO / CONDITIONAL_GO / NO_GO counts,
first-pass yield %, average readiness score, Hypercare active/exited
and exit-on-time %, SLA response/resolution compliance % and open
breaches. Every ratio/average is NULL when N = 0.

## Access

Internal only: external guests and pending accounts are refused.
Tables are door tables (RLS enabled + forced, `pmis_definer` policy
only, no application grant); every read/write goes through the SQL
doors under the caller's region scope (`app.region_ids`).
