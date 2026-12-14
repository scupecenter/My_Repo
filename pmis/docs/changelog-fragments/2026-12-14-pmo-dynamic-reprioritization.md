# Dynamic reprioritization (P1 point 23)

- Funding, risk or strategy changes now propose a new priority order inside
  the allocation carrier (`POST /pmo/allocations/reprioritization-preview`),
  with the drivers named per item, a minimum change threshold and a capped
  rank move per proposal. Off by default; full settings in the request.
- No silent reprioritization: every proposal is `applied: false` and
  `requires_approval: true`. `POST /pmo/allocations/reprioritization-decision`
  is the human approval gate (approver differs from proposer, reason
  mandatory, known ids only); approval applies nothing by itself and the
  approved order is applied through the existing commit/resolve doors.
