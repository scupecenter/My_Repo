# Dynamic reprioritization completed in the allocation carrier (P1 point 23)

- Stored settings `pmo.reprioritization` (migration 11621, extended in place
  with its mirror): off by default, guarded key, admin save with reason,
  If-Match and audit. Preview and decision read the stored settings only; a
  caller can no longer enable the feature from the request body.
- Decision register `pmo_reprioritization_decision`: the approver is the
  signed-in caller and must differ from the proposer, a reason is mandatory,
  and the approved subset, rejected subset and proposals are recorded and
  audited. Nothing is applied; applying the approved order stays with the
  existing commit/resolve doors.
- Allocation page panel: settings form, signal items (funding/risk/strategy
  deltas), preview with drivers named, per-proposal approval, proposer and
  reason, and the recorded decisions list. Arabic and English labels.
- Contract: `GET /pmo/allocations/reprioritization`,
  `POST /pmo/allocations/reprioritization-preview`,
  `POST /pmo/allocations/reprioritization-decision`,
  `GET`/`PUT /settings/pmo-reprioritization`.
