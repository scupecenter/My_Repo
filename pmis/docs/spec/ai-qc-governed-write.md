# AI-04 unified QC and governed write (migration 12102)

Off by default: `ai.config.write.qc = {enabled: false, evidence_required: true,
quarantine_on_blocker: true, anomaly_z: 3.5, max_age_hours: null, required_fields: [],
duplicate_keys: []}`, changed only through the AI write settings door (ai admin, reason,
If-Match, audit) and shown as a toggle in Settings > AI > Write.

- `POST /ai/write/qc` (ai.write right, QC on): deterministic completeness, contradiction
  (date order, sum reconciliation), duplicate id/key, numeric range, statistical anomaly,
  freshness and evidence checks over supplied records, plus optional output reconciliation
  and per-number citation checks. Findings carry severity blocker/warning/note; blockers
  quarantine the record ids. `auto_final_approval` is always false: a critical result is
  never finally approved automatically, a person decides, and corrections are submitted as
  governed write proposals.
- Governed write: every proposal dry-run now carries the QC result (when QC is on) and a
  structured rollback plan. A QC-blocked (quarantined) proposal cannot be approved as-is;
  it must be rejected or corrected and resubmitted. A QC-flagged proposal never runs
  without approval, even in a scope an admin relaxed. Execution still runs as the asker
  through the existing doors, with the existing proposal/approval/audit trail.
- `POST /ai/write/preview`: diff, record count, QC and rollback plan for a closed proposal,
  storing and executing nothing.
- `POST /ai/write/requests/{id}/rollback-preview`: the compensating action for the asker's
  own request, approval required, executed only as a new governed proposal (audited).

Not built here: a persistent quarantine queue with owner/SLA over stored records, and
automatic compensating execution. Both need a stored-record QC sweep; the decision,
severity and quarantine semantics above are the contract that sweep will use.
