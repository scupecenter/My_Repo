# Quality and issues P1 fields — records review 2026-12-05

Source: the registers best-practice review of 2026-12-05 (section 1.3, quality and issues). Migration 4137, mirror `db/sql/4137_quality_issues_p1_fields.sql`. Additive: no table, no contract path, no permission, role or grant change; nothing already recorded changes.

- **Quality**: `inspector` (user, Party), `evidence_file` (file, Description and severity), `reinspection_date` (Dates), `rework_cost` (Result and closure).
- **Issues**: `priority` (list_code, new catalogue `IssuePriority`: Low/Medium/High/Critical, pending and open), `impact`, `escalated_to` (user), `escalation_date`, `evidence_file` (file).

Already fixed: `quality.severity/result/activity` and `issues.issue_status` are Settings lists since 056 (Severity, QIResult, QCActivity, IssueStatus) — the review's "free text" note predates that link. Out of scope: `quality.linked_record` as a validated register link (its target varies; the text stays).
