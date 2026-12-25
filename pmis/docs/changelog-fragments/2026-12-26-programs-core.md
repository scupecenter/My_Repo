# Programs core (Master item 189, decision 605, migration 999750)

Programs are an optional grouping/oversight layer over projects, completed on
the existing `pmo_programmes` (9690) beside portfolios, portfolio-insight and
pmo-benefits — no parallel table. A project works under its Portfolio with no
program; detach is `projects.program_id = NULL` only and deletes nothing.

- Status `DRAFT|ACTIVE|ON_HOLD|COMPLETED|CLOSED`; target benefits linked to
  the pmo-benefits register.
- `PROGRAM_MANAGER` / `PROGRAM_DIRECTOR` (sponsor) / `PROGRAM_COORDINATOR`
  positions scoped per program under FORCE RLS; steering escalation (12340)
  under the authority_matrix ceiling (12705).
- Portfolio totals count projects once (`double_count = 0`).
- New `/programs` API and minimal Arabic/English admin screen (create,
  attach, detach). Joining a program grants no RLS bypass, hold release, FAC
  close or contract_owner change.
