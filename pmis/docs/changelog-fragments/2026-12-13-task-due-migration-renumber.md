# 2026-12-13 — Task due reminder migration renumbered 9620 to 9629
**Fixed**
- Migration 9620 collided with the Slack channel migration of #3883 (created first, keeps 9620). The task due reminder migration is now 9629; its mirror, spec, test, HANDOVER and code comments move together. Number 9629 was verified free on main and in open PR titles; 9624 is used on main and 9628 is reserved. The branch was also refounded on current main. No behaviour change; the reminder stays off by default.
