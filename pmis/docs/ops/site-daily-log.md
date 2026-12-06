# Site Daily Log register (FT2-08, migration 8262)

What happened on a site today: weather, people and equipment on site, work done, work planned next, delays and safety notes.

- Key and module: `site_daily_log`. Two approval levels, one record per site and day or window. Template: `TPL-SITE-DAILY-LOG`.
- Lists are editable in Settings > Dropdown lists: DailyLogWeather, DailyLogDelay.
- Links declared in Settings > Register links (not enforced until the orphan check):
- `contractor_record_id` -> `contractors` (label: contractor_name, team_name).
- `issue_record_id` -> `issues` (label: issue_no, issue_category).
- `incident_record_id` -> `incidents` (label: incident_date, incident_type).
- Permissions: the Matrix row is empty in the seed and no grant is seeded. The module key `site_daily_log` is a new permission module, so the merge of this register is held for the owner's yes.
- Data reset: one part (`site_daily_log`) in `data_reset_parts()`; plan row `site_daily_log` (registers, project).
- Phones: the generic register form and list are responsive; nothing screen-specific.

## Design note

Benchmarked on Procore and Fieldwire daily logs and ISDP site diaries: one row per site per day (the upload template matches on site code and date), with weather, people, equipment, work done and planned, delay reason and hours and a safety note. A delay or a safety event links to the existing Issues and Incidents registers instead of being retyped. It is a normal register, so it works on phones through the register form, has two approval levels and is searchable and exportable.

## Rollout

Applies to: a new register with its template, lists, Matrix row, side-menu entry, data-reset part and declared links. Does not apply: no workflow change, no dashboard card, no automation. New register starts hidden from everyone until the module is granted.
