# Operational Readiness, Hypercare and SLA (999728)

Go / Conditional Go / No-Go readiness gate before PAC/HOTO (blocker
fail = NO_GO, owned conditional fail = CONDITIONAL_GO, approved waiver
counts as pass), Hypercare window with tightened SLA targets and
criteria-based exit, SLA clock per priority P1–P4 (response/resolution,
approved pauses excluded, open past target = BREACHED) and readiness
indicators (first-pass yield, average score, Hypercare exit on time,
SLA compliance; NULL when N = 0). Settings key `om.readiness`. Door
tables with forced RLS; internal only; no parallel dashboard.
