# Report governance (11711)

Verified existing first, not rebuilt: certification request/grant/revoke with expiry and log, lineage snapshots, source freshness and current quality status (10321, this carrier).

Genuinely new here:

- **Definition versioning**: every report definition can be stored as a numbered version with a hash; re-saving the same definition answers the existing version. History is never rewritten.
- **Approval workflow**: draft -> in review -> approved/rejected by a `reports.certify` holder or System Admin, with a reason and audit. An approval supersedes the previous approved version. Separation of duties is a setting. Rollback copies an old version into a new draft that goes through approval again. Two versions can be diffed by definition key.
- **Certification gate**: when `require_approved_for_certification` is on, the existing certification grant refuses a report with no approved version. Off by default, so current certification behaviour is unchanged.
- **Publish + exact-version certification (8422)**: approval publishes the version (`published_at`, `published_version`); a certification grant binds `certified_version` and `certified_definition_hash` to that exact published version, and both the certification and version list flag `certification_stale` once a newer version is published. Schedules pin or follow a version in the scheduling carrier (11712).
- **Quality monitor**: every measured source status (refresh or quality change) is kept as history with retention in settings. The monitor answers per-source trend, change count, flapping, critical-since and stale-measurement alerts instead of only the current badge.
- **Full settings**: `reports.governance` with a guarded write door (System Admin, reason, If-Match, audit) and switches in the governance panel. An admin chooses and activates; no coding.
