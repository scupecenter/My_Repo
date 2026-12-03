# HSE Leading Indicators register (GR-3, migration 4532)

Status: built (migration 4532, mirror `db/sql/4532_hse_indicators_register.sql`; ops `docs/ops/hse-indicators.md`).

## Requirement
A register of the leading safety indicators: scheduled safety walks, observation cards (unsafe act or condition), toolbox-talk attendance and actions, linked to sites, contractors, permits, incidents and NCR. It extends Permits & HSE and Incidents (lagging) by link.

## Built
- Register `hse_indicators` (module of the same name), two approval levels, several records per site, template `TPL-HSE-INDICATORS`, nav entry, one data-reset part.
- Fields in four sections (Entry, Action, Links, Remark): kind, date, observer or lead, observation category, description, attendees, action status, action due, action, links to a contractor, a permit, an incident and an NCR, remark.
- Lists in Settings > Dropdown lists: `HseObservation` (unsafe act, unsafe condition, good practice, near miss) and the kind and action status lists of the migration.
- Declared register links (enforce off until the admin runs the orphan check): contractor, permit (same site), incident (same site), NCR (same site).
- Additive only: no existing table, function, grant or permission changes. The Matrix row is empty and no grant is seeded.

## Follow-ups named on the row (not in this PR)
The indicators as a derived endpoint and dashboard card (observations per site, open actions, days without injury), and a scheduled walk calendar.

## Tests
`apps/api/test/hse-indicators.test.ts` and the register list assertions in `registers.test.ts`. API tests need PostgreSQL.
