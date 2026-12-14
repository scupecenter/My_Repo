# Knowledge governance for AI sources (platform review point 4)

- `POST /knowledge-base/governance/evaluate` returns per-source verdicts
  (owner, approval, expiry, staleness, conflict) and the citable subset for
  AI sources, with citation age named. Off by default; full settings in the
  request. Evaluation only: it writes nothing and creates no second source
  store; the indexing gate reads the same verdict shape.
