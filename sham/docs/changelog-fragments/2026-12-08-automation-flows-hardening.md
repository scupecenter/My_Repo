## 2026-12-08: hardening automation rules (review notes on 4297)
**Security**
- The job gate in the four rule functions now accepts only the job named automation_flows, instead of any non-empty job name (or System Admin as before).
- In-app action link: one slash at the start then a path, and the //host form is refused.
- admin_automation_flow_save in the database requires System Admin as the front end requires, so a delegate with settings-edit permission does not pass.
- No new table, no grant and no change to permission keys.
- A project event trigger (gate decision / request acceptance) in the one automation register, with optional project or portfolio scope, and its notifications through the one notifications door. Rules start off.
