- KCP and Smart QC control points (ISDP-05, migration 1510, contract
  0.15.1510) on the visit-checklist field forms: a control point is
  answered pass/fail with a mandatory photo for every answered point
  (optional non-critical points, measurement acceptance limits, a
  comment on failure, sampling and acceptance-limit settings, and the
  template version pinned per point), a failed point creates its Snag
  (configured active type and stream) and/or its Quality NCR record
  (configured stage and target days) automatically at the failure,
  linked from the point with no duplicates on replay, and approval,
  rejection or rework is per point by somebody other than the
  executor. Site QC report, the Dashboard quality card section for the
  points, central notifications and an AI draft summary are included.
  Forms without a control point behave as before. The QC review (points,
  photo evidence, approve/reject/rework, site report, AI draft) is in
  Field mode under the sent forms of the site; removing the last point
  keeps the quality settings switched off instead of trapping Settings.
