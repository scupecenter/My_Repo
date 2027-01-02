# PMI-08 sustainability report single source (#4015)

The sustainability template now reads the one business case named by
`business_case_ref` through its door: ESG metrics and the ethics
register aggregates (declarations, overdue, undeclared/escalated
conflicts, supplier coverage, code version, by-category) are computed
server-side from that source. Manual metrics/counts are refused,
declaration/supplier thresholds are settings, and the panel asks only
for the business-case ID plus optional narratives — no re-entry, no
duplicate aggregation.

- Hardening: aggregate parity with the owning carrier (cadence/grace,
  evidence-complete declarations, assessor conflicts, escalation-due,
  supplier failed/below-threshold/zero assessments), percent rates,
  measured impact deviations and acceptance/closure/benefits links,
  business-case read permission enforced, explicit OpenAPI schemas and
  full sustainability settings in the panel.
