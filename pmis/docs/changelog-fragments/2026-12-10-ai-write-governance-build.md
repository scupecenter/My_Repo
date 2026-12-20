## 2026-12-10: AI write governance build

**Build:** the governance layer over the write side (2020) was implemented after the design was approved and the five questions settled with the recorded recommendations. Everything stays off by default.

**Stages and allowlists:** each scope gains a phase (off/pilot/general) with a people list for pilot, and allowlists for providers and models — an empty list allows nothing.

**Dual save:** any loosening change (towards enabling or widening) is staged temporarily and applied by a second ai admin through an independent confirmation door; tightening is always applied immediately, even during an anomaly stop.

**Anomaly stop:** the write gate monitors write traffic and switches writing off by itself when thresholds are exceeded (hourly rejections, per-person quota, quiet hours, a run of provider errors), with an audit line and a notification to the System Admins.

**Reviews log:** a monthly governance-reviews table (KEEP, forced RLS, a `pmis_reset_owner` grant, excluded from wiping) and a review-recording door.

**Status door:** key ages with rotation due (90 days), the staged change, the last review, weekly proposal counters and the top rejection reasons.

Write governance gains `proposal_ttl_hours` (1..168, default 24; stale proposals expire in the retention sweep), `maker_checker_scopes` (default status moves and documents: a second `ai.write` holder must confirm even while the global second-approver switch is off) and `require_reason` for approve/reject decisions. A region-scoped `ai.write` right may propose and decide; execution still runs as the asker through the domain doors. Relaxing any of these is a two-admin staged save.
