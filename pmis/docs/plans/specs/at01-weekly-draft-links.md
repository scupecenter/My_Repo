# AT-01: the weekly status draft shows its fields as links

Status (checked against main 2026-12-09): 3 of 3 points executed, 0 open.

Source: deep review area 5, row AT-01. The draft stays read only: nothing is stored, nothing is sent, the text stays editable and copyable.

## Behaviour
Above the editable text of `SiteWeeklyDraft` (Site page): current and next milestone and progress link to the site (`?tab=stages` and the task grid), each open issue to its Issue Log record `/registers/issues?record=<entity_id>` (plain text when the issue has no readable register record), the stopped-at task to `/sites/<site_id>?task=<task_id>`.

## API (additive, no migration)
`GET /sites/{id}/weekly-status-draft`: `open_issues[].register_entity_id` (the logical id of the register record behind `issues.register_record_id`, read under the caller's own row access; null when hidden) and `stopped_at.task_id`. Contract 0.15.6204. No grant, role or permission change.

## Plan and tests
Service query, contract and generated types, mock, component, en/ar labels. Tests: `weeklyDraft.test.tsx` (links, no stopped link) and `weekly-draft.test.ts` (the two ids).

## Done (verified 2026-12-09)

route /sites/{id}/weekly-status-draft with register_entity_id and stopped_at.task_id; 0.15.6204 in contract; pages/weeklyDraft.test.tsx; api test weekly-draft.test.ts
