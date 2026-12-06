# Spec: unified filter on the Field changes log

- Admin > Logs > Field changes gets the shared `+ Filter` (`UnifiedFilter`, screen `field-changes`): date, action, entity type, entity ID, field, via, module, region, site.
- The saved-view service accepts the new screens (`audit-log`, `field-changes`, `security-log`) under the same reader right as the Audit Log (`requireLogReader`).
- The filter compiles over the newest 20000 rows the log function returns, so it only narrows; when the window is full a `logs.filter_window` hint shows (`fc-filter-window`).
- No migration; no rule change.
