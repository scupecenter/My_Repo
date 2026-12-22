# Role visibility + PMO-type depth + single-engine reconciliation (R1-8, 10140)

- Every PMO role level now sees only its depth (P1-13): executive sees portfolio rollups, never record
  drill or audit columns; PMO sees the whole portfolio; delivery sees only its own projects, filtered by
  portfolio membership (`GET /reports/visibility`).
- The depth follows the live PMO type (P1-17): Controlling shows the deeper controls (variances, audit),
  Supportive lighter — read live from the `pmo.type` setting, never copied (`GET /reports/visibility/depth`).
- One engine (P1-14): the Center consumes the PMO-09 metrics dictionary (#3874) and never computes a
  metric of its own (`GET /reports/visibility/metrics/:key/value` reads `pmo_metric_value`). The
  reconciliation registry maps every Center report to exactly one dictionary metric, and
  `POST /reports/visibility/reconciliation/runs` flags any drift.
- Load test (25 concurrent visibility reads) and security tests (executive / delivery depth) in
  `report-visibility.test.ts` (m-44).
