# [DRAFT-SPEC] N-098: smart dispatch suggestion (skill and load)

Status: built in this PR (migration 0827, contract 0.15.827), stacked on #602 (assignment rules). Spec kept for the decisions.

## Agreed requirements
From the verified work list (N-098, source ISDP): "Suggest assignee by region, skill and load: the system proposes who a task goes to, by region, skills and current load." Missing part built here: the skill and load suggestion, appended to #602. Settings location: Workflow (the suggestion surfaces in Settings > Alerts > Automation next to the assignment rules, and in the reassign dialog of the Absence/Workload flow).

## Decisions and source
- Approved by Ahmed on 2026-11-28 ("يبنى كله", all 109 items; N-098 claimed and accepted 23:55). Rules that apply: additive migrations only, no permission widening, hide never delete, Arabic and English everywhere, everything configurable in an existing Settings section, reuse existing mechanisms, no other platform names.
- A suggestion never assigns: it only ranks people already eligible for the level (the Responsibility Matrix, the grants and the region decide eligibility, exactly as the assignment rules do) and pre-fills the picker; the lead still decides with a reason. Only someone eligible for the level (or a System Admin) sees its suggestions.
- The skills a person has live in the guarded setting `dispatch.skills` (a System Admin manages it, a reason each time, audit `dispatch_skills_update`). Skill codes reuse the capacity-plan catalogue (#589) when it exists: the task's skill is the `skill` of the capacity-plan effort row that names the task code; when no effort row exists the task carries no skill and ranking is by load only. Records carry no skill.
- Ranking: skill match first, then lightest open load (open balls pinned to the person across tasks and records), then name; at most 5 candidates; the first is flagged `suggested`.
- Numbering: migration 0827 (db/sql 827 + prisma mirror; re-scanned live before push). Contract label 0.15.827.

## What was built
- Database (migration 0827): the guarded setting `dispatch.skills` (`{"user_skills": {user_id: [skill_code, ...]}}`, up to 200 people, up to 30 codes each, a code is 1..40 characters, people must be active users); doors `dispatch_skills_state()` and `admin_set_dispatch_skills(body, reason, version)` (System Admin only, reason, If-Match through `settings_etag`, one audit row `dispatch_skills_update`); `dispatch_task_skill(task)` (STABLE, reads `capacity.plan` when it exists); `assign_suggest_task(task, kind)` and `assign_suggest_record(record, kind)` (STABLE; the caller must be eligible for the level or a System Admin; records return `skill_match` NULL). No new table.
- API: `GET` and `PUT /settings/assignment-rules/skills` (If-Match), `GET /settings/assignment-rules/suggest/task/{task_id}?kind=entry|review|approve`, `GET /settings/assignment-rules/suggest/record/{record_id}?kind=...` (the kind query is required: the level being decided).
- Web: a "Dispatch skills" card in Settings > Alerts > Automation (list, add a person, comma-separated codes, save the whole map with a reason); a "Suggested" list in the reassign dialog (task scope) that ranks the eligible people with skill match and open load and fills the picker on click.
- No stored suggestion: every read computes live; nothing is written when a suggestion is shown.
- Relations map: unchanged (no new table; the setting lives in `settings`).
