# Report feed for business intelligence tools

The system can offer a read-only feed of report data to a business intelligence tool. It is off by default.

1. A System Admin switches the feed on in Settings, through the audited admin save. The setting holds the on or off switch, a row cap per call (1000 by default) and the owner accounts that may read.
2. A separate token scope, `reports:bi_read`, is carried on its own. It is issued only to a named account, and only while the feed is on.
3. A gate checks every call, and every read leaves an audit entry. No new table, view, role or permission key is added.
4. Daily call budget. The same setting has a daily budget of calls, from 0 to 100000. 0 means no budget, and that is the default. When a budget is set, the gate counts the owner's reads of the day (in UTC) from the audit log and refuses further calls with `rate_limited` until midnight UTC. The datasets endpoint `/bi/datasets` shows the budget (`daily_budget`) and the use so far (`daily_used`).
