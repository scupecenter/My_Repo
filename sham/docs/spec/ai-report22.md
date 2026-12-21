# Report Center AI and customized reports (persisted)

AI-03.01 AI-03.02 AI-03.03 AI-03.04 AI-03.05 AI-03.06 AI-03.07 AI-03.08 AI-03.09 AI-03.10 AI-03.11 AI-03.12 AI-03.13 AI-03.14 AI-03.15 AI-03.16 PLATREV-20 PLATREV-21 PLATREV-23 PLATREV-24 PLATREV-25 PLATREV-30

Surface in its place: Report Center link + route `reports/ai-report22`, API `ai/design48/report22/*`.
Stored hierarchical settings (global/tenant/project/role/user, preview/save/rollback/export/audit), scoped records with links/events, notification outbox with DLQ, background trigger tick, real permission-grid checks (reports module; the six report permissions view/draft/edit_definition/publish/propose_data/approve_data are independent and publish is never approve_data) with server-derived scope; request-body scope/permissions are rejected. A proposed data edit is only a diff awaiting approve_data; nothing edits source data silently or directly. A share recipient sees data under their own scope. Hypotheses and forecasts are labelled. Migration 12048 (idempotent core, RLS forced, doors only).
