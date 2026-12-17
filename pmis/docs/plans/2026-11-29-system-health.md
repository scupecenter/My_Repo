# System health page (N-095, part 2)

Status (checked against main 2026-12-09): 4 of 4 points executed, 0 open.

## Done (verified 2026-12-09)

## What it does
Settings, Data, System health (System Admin only). One read-only page:
- the answer of the public health door (overall status; database, mail, log integrity and jobs);
- the mail queue (queued, retrying, given up in 24 hours) and the last mail sent;
- the last run of each job (result and start time);
- the last deployment (version and time) and the number of open security alerts.
A Refresh button reloads the numbers. Nothing is created, changed or sent, and no timer reloads it.

## Reused
GET /health, GET /admin/mail/status, GET /admin/job-runs, GET /admin/deployments and GET /admin/security-alerts, with the rights those already have. No permission is widened.

## Not included
The maintenance banner is part of the sign-in screen work (N-107). Training mode and the configuration diff are separate PRs.

## Tests
Web (SystemHealth.test.tsx) and Playwright system-health.spec.ts (EN, AR, 390px phone).
