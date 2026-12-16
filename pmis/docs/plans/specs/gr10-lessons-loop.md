# GR-10: Lessons loop

Status: part 1 built (migration 7110, no contract change). Parts 2 and 3 below. Source: owner decision 10 of 11 (29 Nov): lessons exist and are linked to incidents and issues; missing: link to risks, NCR and the contractor, an "applied to the template / checklist" status, similar lessons shown when a phase starts for a site of the same type or the same contractor; categories and reviewers come from Settings.

Common rules: additive migrations; nothing deleted; no permission widening; nothing public; EN and AR; Settings for every feature; links to existing registers.

| Part | What | Where | State |
| --- | --- | --- | --- |
| Incident, issue links | lessons_learned.incident_id, issue_id | 0596 | on main |
| NCR link | lessons_learned.ncr_record_id -> ncr_capa | 1155 (#1134) | on main |
| Categories | LessonCategory list | 0184, Settings > Lists | on main |
| Applied to | LessonAppliedTo list (open) | 1503 | on main |
| Risk link | lessons_learned.risk_entity_id -> risks, enforce off | 7110, Settings > Register links | this PR |
| Contractor link | lessons_learned.contractor_record_id -> contractors (company), enforce off | 7110, Settings > Register links | this PR |
| Applied to template / checklist | two values of LessonAppliedTo, editable in Settings > Lists | 7110 | this PR |
| Similar lessons at phase start | read function by site type; its own PR | 7111 | second PR |
| Who reviews | from Settings | not built | held: reviewer/permission logic, owner decides |

Reuse: `register_links` (the catalogue gives the picker, Related records panel, orphan report and filters), `list_values`. Switch the risk and contractor checks on per link in Settings > Register links after the orphan check.
