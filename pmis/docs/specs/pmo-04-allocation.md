# PMO-04: Dated resource allocation, request-and-commit, conflicts and simulation

Status: built 2026-12-11 (migration 9669, contract 0.15.9669). PMO tab row 19, Phase 2.

## What it is

Dated allocation of people to sites by hours or by percentages, with the skill of
each row, a request-and-commit workflow, conflict resolution for over-allocated
weeks, and allocation simulation. A simulation never writes anything and is never
applied before approval.

## What it reuses (not rebuilt)

- **Capacity planning (#1550, migration 1463, setting `capacity.plan`).** The
  weekly hours of a person come from the `people` entry of the plan when present,
  else from the allocation default weekly hours. The skills a request may name
  are the skills of the plan.
- **Competencies register (#3400, migration 8616, table `staff_competencies`).**
  The skill match of a person reads the competencies the person holds: a direct
  match is a competency code equal to the skill code, and the best level held is
  the highest of Awareness, Practitioner, Advanced, Trainer.
- **What-if simulation (#1933, migrations 2680/2681/9303).** The saved-scenario
  shape (name, proposals, last summary, version check, hide never delete),
  the run-never-writes rule, the rate limit and the RLS + SECURITY DEFINER door
  pattern are taken from it. The simulation engine itself is allocation-specific
  (weekly loads per person), not the what-if schedule engine.
- **Resource levelling of N-096 (#795, `GET /capacity/levelling`).** That door is
  read-only: it suggests a shift and a person decides. It has no dated
  allocation, no skills matching, no request-and-commit and no simulation, so it
  does not cover this item. This item is the write side: a person decides and
  the system applies the decision.

## Setting `pmo.allocation`

The PMO type is a setting (`pmo_type`: supportive, controlling, directive or
strategic; default controlling). It gates no feature: every feature and every
setting is available in every type. The other values:

- `default_mode` (hours or percentages, default hours).
- `default_weekly_hours` (1 to 168, default 40).
- `over_allocation_pct` (50 to 200, default 100): the threshold above which a
  week counts as over-allocated.
- `request_ttl_days` (1 to 30, default 7): a request past this age without a
  decision is flagged expired.
- `simulation_weeks` (1 to 26, default 8): the horizon a simulation reports.
- `notify_decisions` (default off): a commit, release, cancel or resolve
  tells the requester and the allocated person in the inbox (kind
  `pmo_allocation`, registered in the notification catalogue), linking to
  the allocation page.
- `reallocation_enabled` (default off), `reallocation_go_live_weight`
  (0-100, default 60), `reallocation_capacity_weight` (0-100, default 40;
  at least one weight above zero), `reallocation_min_score` (0-100,
  default 50) and `reallocation_horizon_weeks` (1-26, default 8): the
  capacity reallocation preview below.

Guarded like `capacity.plan` (`settings_guarded_keys`): a System Admin edits it
with a reason, a step-up and If-Match; the save is audited `pmo_allocation_update`.

## Tables

- `pmo_allocations`: site, region, person (id or name), skill code, mode
  (hours or percentages), hours or percentage, dated span, status (requested,
  committed, released, cancelled), note, decision reason, version, requester
  and decider, `removed_at` (never deleted, only hidden). Part of the data
  reset, sites part.
- `pmo_allocation_simulations`: a saved scenario (name, note, region, version,
  summary of the run, `removed_at`).
- `pmo_allocation_simulation_items`: the proposals of a saved scenario.

All three have row-level security enabled and forced, a SELECT-only policy, no
grant to the app role, and are reached only through SECURITY DEFINER doors.
Decisions are audited (`pmo_allocation_applied`).

## Workflow

1. **Request.** A lead with `sites` edit on the region requests capacity for a
   person and a skill, by hours or by percentage, over a dated span. The skill
   must be in the capacity plan. The answer carries the weeks the request would
   push over capacity.
2. **Commit.** A lead with `overrides.reassign` administer commits a requested
   allocation. The requester cannot commit an own request. While any week of
   the span is over capacity the commit is refused with 422
   `conflict_over_allocated`.
3. **Resolve.** Move the span to other dates, reduce the hours or percentage,
   or reassign the row to another person. A committed allocation must come out
   with no over-allocated week left.
4. **Release / cancel.** A committed allocation is released; a requested one
   is cancelled. Every decision carries a reason (3+ characters) and the
   version last read (412 when it moved).
5. **Conflicts.** `GET /pmo/allocations/conflicts` lists the over-allocated
   weeks of the committed allocations, one row per person and week, with the
   load percentage.
6. **Simulation.** `POST /pmo/allocations/simulate` runs up to 20 proposals
   against the committed allocations and reports per-person weekly loads
   (ok up to 85%, tight up to the threshold, over above). It writes nothing.
   A run can be saved as a scenario (`GET`/`POST /pmo/allocation-simulations`,
   `GET`/`PUT /pmo/allocation-simulations/{id}`, `DELETE` hides it);
   saving needs `overrides.reassign` administer.
7. **Reallocation preview.** `POST /pmo/allocations/reallocation-preview`
   ranks up to 20 candidate site allocations (each with its go-live date) by
   go-live urgency and the actual team capacity from the simulation door,
   using the settings weights, minimum score and horizon. It returns a
   ranked recommendation (`protect`, `resolve_first`, `defer_or_reassign`,
   `schedule_after`) plus baseline (input order, manual) vs recommended
   metrics: booking conflicts, replan minutes (45 per manual conflict + 15
   review per displaced candidate) and go-live hit %. Preview only:
   `applied` is always false, nothing is written, and an authorized human
   decides through commit/resolve (audited there). Off by default: while
   disabled it returns `enabled: false` with no recommendations.
   Deterministic benchmark (`apps/api/test/pmo-allocation-reallocation.test.ts`,
   6 telecom sites, 2 teams at 40 h/week, triple-booked weeks 0-1, same
   sample both sides): before 4 booking conflicts, 320 excess hours, 240
   replan minutes, go-live hit 2/6 = 33.33%; after 0 conflicts, 0 excess
   hours, 60 replan minutes, go-live hit 6/6 = 100%.
8. **Export.** `GET /pmo/allocations/export` downloads the list (the same
   region scope and filters) as CSV.

## Weekly load

Hours spread evenly over the weeks of the span (Monday to Monday). A percentage
row is that percentage of the person's weekly hours. A week is over when its
load exceeds `over_allocation_pct`.

## Web

Page `pmo/allocation` (nav `pmo_allocation`, work group): the conflicts section,
the allocations table with commit, release, cancel and resolve, the request
form, the simulation run with save, the CSV export, and the settings section
(PMO type select, the defaults and the decision-notification switch, saved
through the guarded settings dialog).

## Tests

- `apps/api/test/pmo-allocation.test.ts`: request, requester-cannot-commit,
  commit, commit refused while over, resolve (move, reduce), release, cancel,
  conflicts, skills, simulation (no write), saved scenarios (save, list, 412,
  hide, 404), settings doors.
- `apps/api/test/pmo-allocation-reallocation.test.ts`: deterministic
  before/after benchmark (conflicts, replan minutes, go-live hit %). The
  preview door itself is covered in `pmo-allocation.test.ts` (off by
  default, ranked when enabled, no write).
- `apps/web/src/pages/PmoAllocation.test.tsx`: the seeded conflict, commit of
  the seeded request, a new request plus simulation, saving the PMO type.
- `tests/db-security/cases/F5_grants_rls_inventory.sql` case RL-INV-12: the
  three tables have RLS enabled and forced and no direct grant to `pmis_app`.

## Endpoints

`GET /settings/pmo-allocation`, `PUT /settings/pmo-allocation`,
`GET`/`POST /pmo/allocations`, `GET /pmo/allocations/{id}`,
`POST /pmo/allocations/{id}/commit`, `/release`, `/cancel`, `/resolve`,
`GET /pmo/allocations/conflicts`,
`GET /pmo/allocations/skills/{person_id}/{skill}`,
`POST /pmo/allocations/simulate`,
`POST /pmo/allocations/reallocation-preview`, `GET /pmo/allocations/export`,
`GET`/`POST /pmo/allocation-simulations`,
`GET`/`PUT`/`DELETE /pmo/allocation-simulations/{id}`.

## Qualification eligibility (PMI/PRINCE2 wave 2026-12-14, PLC-078/099)

Skills matching showed competency expiry but no door enforced it: an
expired qualification could be requested, committed and reassigned.
Now the stored `pmo.allocation` setting carries
`qualification_guard_enabled` (off by default), `critical_skill_codes`
and `qualification_warn_days`. While the guard is on, a critical skill
needs a direct Competencies row (8616, holder or employee number) valid
through the allocation end; expired, missing, mid-span expiry and an
unnamed person are refused (`qualification_expired` /
`qualification_missing`) at request, commit and resolve/reassign — the
PLC-099 rescheduling path included. `GET /pmo/allocations/skills/...`
also returns the `eligibility` verdict (eligible / expiring_soon /
expired / missing / not_critical / guard_off) from
`qualification.rules.ts`, the one verdict reports, notifications
(decision notices unchanged), Ask/AI and mobile read. No new table, no
parallel register: competencies stay in 8616, capacity in #1550.

Completion (2026-12-14): the three guard keys are editable on the
allocation settings screen (Settings > Screens > Allocation, EN/AR,
reason, If-Match, audited through the same door; mocks mirror the
contract). The skills door accepts `?end_date=` (the allocation end the
qualification must stay valid through, default today) and also returns
`expiry_warning` (eligible, but expiry falls inside
`qualification_warn_days` after the end — renewal is flagged before it
lapses) and `alternatives`: other holders of the competency whose
qualification is valid through that end, best level first; an expired
holder never appears. Acceptance, covered in
`apps/api/test/pmo-qualification.test.ts`: an expired mandatory holder
is refused for critical work, a qualified alternative appears, and a
near expiry warns before it lapses. The carrier was merged with current
main (conflicts resolved by union; catalogue/nav counts combined).

## Project-initiation Resource/Team/Competence plan (2026-12-14)

`initiation-resource.rules.ts` (same pmo-allocation home, no parallel
team store): completeness verdict for the resource plan on the
initiation card — plan owner and team lead, roles owned with dated FTE
demand, every critical role naming its skill and either a holder whose
competence is eligible through the span (verdict from the existing
`qualificationEligibility`, expiry warned, never silent) or a dated,
owned hiring/contracting fill action; next competence-review date for
ongoing competence. Mandatory vs optional is settings-driven
(`plan_required`, `require_critical_role_holder`,
`require_competence_evidence`, review cadence; unknown keys refuse).
Relations are by reference: initiation card, project, PLC stage/gate;
the verdict projects one PMO/Dashboard row and deterministic triggers
(ready/blocked, competence review due, critical-role fill due) with
audit events — sending stays with the centralized notifications unit,
assignment with this carrier's allocation doors. Permissions:
`pmo.allocation.initiation.view/edit/review/approve`, settings under
`admin.settings`.

AI draft for the plan or a team/competence record: target place/ref,
values, attributes, relations, owner, dates, dependencies, evidence,
per-field sources (or labelled inference) and a diff; deterministic
idempotency key; review/approve re-check current permission, AI can
never decide, approver differs from proposer, stale base version
refuses, no official record/request-commit commitment/sending before
approval (`assertInitiationResourceDraftApproved`), undo returns the
revert patch with its audit event. AI drafts are off by default.

## Initiation Resource/Competence, roles and AI draft (INIT-05/PMI-07/INIT-AI, 318-320)
- `POST /pmo/allocations/initiation-assessment`: critical roles,
  competence evidence (one qualification calculator), role holders,
  competence gap report (expired/missing gaps, expiring-soon warnings,
  by-skill counts, deduped triggers), PMO/Dashboard row. Preview only
  under the caller's sites view scope; assignment stays with
  request/commit and the stored qualification guard.
- `POST /pmo/allocations/roles`: role matrix 318-320; Senior Supplier
  commits resources, PM inside stage tolerances, PMO Controlling above
  PM without overriding Sponsor/Board/Assurance/Acceptance, and a
  critical-qualification waiver is Sponsor/Board only.
- Settings: `initiation_ai_draft_enabled` (admin, reason, step-up,
  If-Match, audited with the allocation settings; off by default).
- `POST /pmo/allocations/initiation-ai-draft`: draft only under the
  caller's own permission/scope; AI never commits, assigns, approves,
  submits, sends or activates.

## PMI-07 qualification completion (2026-12-14)

- Stored settings (admin, reason, step-up, If-Match, audited):
  `qualification_warn_only` (gaps warn before assignment and in the gap
  report, never refuse), `qualification_min_levels` (minimum level per
  skill), `qualification_proof_required_skills` (certificate/proof
  reference distinct from level; no expiry date is never silently
  permanent for these skills), plus `initiation_ai_draft_enabled` now
  stored by the same door.
- One verdict (`qualification.rules.ts`, mirrored by the database guard
  at request, commit and reassign): missing, expired, below minimum
  level, proof missing, proof with no expiry, expiring soon, exempt.
- Exemptions (`pmo_qualification_exemptions`): Sponsor/Board authority
  only, never for oneself, reason and duration (at most 366 days)
  mandatory, grant/revoke audited, holder notified.
- Gap report (`GET /pmo/allocations/qualification-gaps`) from the live
  Competencies register with renewal due dates and eligible alternatives
  per gap; the allocation screen shows it as the pre-assignment warning,
  filtered by the selected skill. Skills door returns
  `pre_assignment_warning` and `renewal_due`.
