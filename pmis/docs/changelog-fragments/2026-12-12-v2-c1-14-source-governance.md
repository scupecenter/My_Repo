## 2026-12-12: Report source index governance (migration 10321)

### Reports
- Every source card in the index shows the approximate row count, the last update with a "stale" tag past the configurable threshold, and the data-quality status (ok/warning/critical) with the measurement time; a source falling to critical suspends the certification of the reports that use it and notifies their owners.
- LookML-style certified reports: certification request and review, a "Certified" badge, a 180-day term with a review reminder 14 days before expiry, withdrawal when the definition changes or a source turns critical, and a full certification log.
- Lineage tracking: for every column the source register, the source column and any transform in between, as a graph (source → column → report), with a lineage snapshot stored with every run and branches without grants pruned.
