## 2026-12-05 (added): Activating the first chain rule on approval (G5, migration 8040)
**Added**
- An enabled chain rule: on final approval of an issue (issues) one pre-filled risk draft (risks) opens (the risk statement from the root cause, and the mitigation action from the corrective action) — one draft per source record and rule, every opening audited, and a broken rule never stops the approval.
**Decisions**
- The seeded rule alone is enabled; new rules still ship off by default. The readiness, invoices and acceptance chains were not seeded because they need an owner decision (a single target per site, unconfirmed fields, and no separate acceptance register); they are configured from Settings.
