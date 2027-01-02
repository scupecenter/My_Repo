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

## Qualification eligibility (PMI-07, PLC-078/099)

Skills matching showed competency expiry but no door enforced it: an
expired qualification could be requested, committed and reassigned.
The stored `pmo.allocation` setting now carries the complete guard,
off by default: `qualification_mode` (`off` / `warn` / `block`; the
older `qualification_guard_enabled` boolean is derived and reads as
block), `critical_skill_requirements` (per critical skill: minimum
level Awareness < Practitioner < Advanced < Trainer, a mandatory
certificate with its exact `certificate_code` when named,
`require_evidence`, `require_expiry`; `critical_skill_codes` is kept
in step), `qualification_warn_days`, `qualification_waiver/exemption_enabled`
with `qualification_waiver/exemption_max_days`, and
`qualification_notify_enabled`. A mandatory certificate also demands
evidence and an expiry; no expiry recorded counts as valid only when
neither the requirement nor a mandatory certificate demands one.

One verdict, everywhere: `qualification.rules.ts` computes it for the
API skills door, the initiation assessment and the gap report, and
the database doors in migration 9669 enforce the same verdict at
request, commit and resolve/reassign (the PLC-099 rescheduling path
included). Statuses: eligible / expiring_soon / expired / missing /
below_min_level / certificate_missing / evidence_missing /
expiry_missing / waived / not_critical / guard_off, with `eligible`,
`blocked` and `warning` named separately. Block refuses with the
named code (`qualification_<status>`); warn assigns with the warning
in the response, audited with the decision, and — when
`qualification_notify_enabled` is on — one central notification per
state to the holder and requester (deterministic title, so repeats
collapse; kind `pmo_allocation`, no parallel engine). An expiring
qualification inside the warn window after the allocation end warns
for renewal before it lapses, in both modes.

The Competencies register owner (8616) records proof as `certificate_no`
(with `competency`, `competency_level`, `holder_user`/`employee_no`,
`expiry_date`); a named `certificate_code` must match that recorded
certificate number, and a mandatory certificate also demands it as
evidence with a recorded expiry — level or expiry alone is never proof,
and no expiry is never silently permanent where proof is required. The
database guard and gap report name `proof_missing`, `evidence_missing`
and `expiry_missing` distinctly instead of collapsing them into expired.

Approved waiver/exemptions (`pmo_qualification_exemptions`, RLS forced, definer
doors only, data-reset covered): `POST
/pmo/allocations/qualification-waivers` (alias `qualification-exemptions`)
is System Admin (the
Sponsor/Board authority of the role matrix) with step-up and a
reason, never for oneself, only for a stored critical skill, at most
the stored maximum days, and only while waiver/exemptions are enabled; revoke
keeps the row and the block returns. A waiver/exemption covering the span
assigns with a `waived` warning; expired or revoked waiver/exemptions do not.

`GET /pmo/allocations/skills/{person_id}/{skill}?start_date=&end_date=`
returns the verdict, active waiver/exemptions, `expiry_warning` and
`alternatives`: other holders meeting the same level, certificate,
evidence and expiry requirement through the allocation end, best
level first; an expired or under-level holder never appears. The
assignment screen checks eligibility before requesting, shows expiry
and alternatives (clicking one fills the person), approves a waiver/exemption,
and loads `GET /pmo/allocations/qualification-gaps`: the live gap
report computed from the Competencies register and open allocations
for the critical skills (never caller-supplied rows), with by-skill
counts and one deduped trigger per gap, expiring qualification or
waiver/exemption. The initiation assessment likewise reads holder competencies
and gaps from the live register when the caller supplies none.
Settings are editable on the allocation settings screen (EN/AR,
reason, If-Match, audited through the same door; mocks mirror the
contract). Acceptance: `apps/api/test/pmo-qualification.test.ts`
(rules), the PMI-07 case in `apps/api/test/pmo-allocation.test.ts`
(DB doors, waiver/exemption, gaps, notification, commit/reassign) and
`apps/web/src/pages/PmoAllocation.test.tsx` (screen).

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
  critical-qualification waiver/exemption is Sponsor/Board only.
- Settings: `initiation_ai_draft_enabled` (admin, reason, step-up,
  If-Match, audited with the allocation settings; off by default).
- `POST /pmo/allocations/initiation-ai-draft`: draft only under the
  caller's own permission/scope; AI never commits, assigns, approves,
  submits, sends or activates.
