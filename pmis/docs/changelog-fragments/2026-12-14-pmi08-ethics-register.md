# PMI-08 ethics register and ESG classification (#3864)

Versioned code of conduct with periodic per-person declarations
(who/when/code version/due/overdue, audited), conflict-of-interest
records with undeclared-conflict detection, escalation owner and unified
notification, defined supplier criteria (weights total 100) assessed
against existing suppliers, classified environmental/social metrics
(category, lifecycle, impact, method, factor, source, unit, target,
decision), full settings with thresholds/cadences/channels, and the
auditable `ethics_register` aggregate the sustainability report reads
from the business case. Migration 11624 expanded in place (guard
trigger, mirror byte-identical), no parallel engine.

- Hardening: zero-assessment and below-threshold supplier gates,
  declaration evidence/rate, code effective date, escalation-due
  conflicts with owner fallback (reviewer, lead Sponsor, Executive) and
  configured email channel, ESG period/review clock and required
  indicator categories, measured impact deviations in the verdict,
  lead-Sponsor/Executive-only approval (never creator or clearing
  reviewer), real AI-draft apply/undo of the register, full settings UI
  and merge-without-loss register updates.
