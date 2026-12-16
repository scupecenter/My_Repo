# PMO-03 — Stage gates + decision rights + maturity ladder

Contract 0.15.9795, migration 9795 (`pmis/apps/api/prisma/migrations/9795_pmo_stage_gates/migration.sql`,
mirror `pmis/db/sql/9795_pmo_stage_gates.sql`). Product display name: PMIS.

## What it is

Five seeded gates (idea, business case, plan, execution, closure) with entry and exit evidence.
One documented decision (`go`, `kill`, `hold`, `recycle`) per gate moves a project or a site, and the
latest decision per gate is the state. Decision rights read the live PMO type setting. A maturity
ladder of 1–5 has an editable target (default 3).

## What is reused, not rebuilt

- **OKRs (migration 4245, merged #3139).** A decision may link an existing goal (`goal_id`); the
  state carries `goal_health()` for each linked goal the caller may read (`goal_can_read()`).
  Nothing about goals is rebuilt here.
- **Quorum engine (#3528, migrations 9120/9124).** A gate attaches a quorum policy by id
  (`quorum_policy_id`, area must be `pmo_stage_gate`). Votes go through the existing
  `approval_quorum_vote` (subject_type and area `pmo_stage_gate`); the backing is read through
  `approval_quorum_evaluate`. No quorum logic is duplicated. One active policy per area governs:
  the evaluation reads the branch of the attached policy out of all active policies of the area,
  so gates that share the area share the policy that decides them.
- **Permission engine (#1940, migrations 2970/2971).** Decision rights reuse
  `app_actor_is_admin`, `app_actor_is_system_admin` and `app_actor_region_filter`. No permission
  logic is duplicated.
- **PMO type setting (PMO-13, #3865, migration 9612).** The type is a setting, not a feature
  switch: `pmo.type` holds a jsonb string (`supportive`, `controlling`, `directive` or
  `strategic`), default `controlling`. `pmo_type()` reads it exactly as PMO-13's `pmo_type_get()`
  does and falls back to `controlling` when the row is missing or unreadable, so the gates work
  before and after PMO-13 merges. PMO-13 owns the editor (`pmo_type_get` / `pmo_type_set`); this
  migration only seeds the row (the same row PMO-13 seeds) and reads it live. The decision rights
  follow PMO-13's governance table: `supportive` → the project decides and compliance is guidance,
  `controlling` → the PMO approves with mandatory compliance, `directive` → the PMO decides and
  manages directly, `strategic` → the portfolio board decides. Every feature and setting stays
  available in every type; switching the type loses nothing (decisions are append-only and the type
  is read live on every call).

## Decision rights (live type)

| Situation | Who decides |
| --- | --- |
| Any gate, any type | A System Admin |
| Gate with an attached quorum policy, while the `approval_quorum` area is on | The policy's eligible voters (a System Admin may also vote) |
| Strategic (every gate) | The portfolio board (attached quorum), or a System Admin fallback; a settings admin does not decide |
| Supportive, with a linked goal | The goal owner, or a settings admin |
| Controlling | A settings admin approves (all regions); compliance evidence is mandatory and a passed gate is locked |
| Directive | A settings admin decides and manages directly (all regions); a passed gate may be held or recycled to reopen it |
| Supportive without a goal | A settings admin (all regions) |

Under Supportive, exit evidence is guidance: a `go` needs the entry evidence and a note, and the
exit evidence may follow. In every other type a `go` without the full exit evidence is refused.

`GET /pmo/stage-gates/decision-rights` returns the rule in words (`rule_en` / `rule_ar`), the
mode (`quorum` or `role`), the policy and its eligible voters when one is attached, the
gate-scoped `quorum_subject_id` votes are cast against (so an approval earned at one gate never
carries to another gate of the same subject), and whether the caller may decide. The gate state
carries the same `quorum_subject_id` per gate, next to `next_round`. It also returns
`can_approve` (optional `amount`/`currency` query): routing by the live type plus the financial
delegation band, through the one PMO-type door (`pmo_can_approve`, #3865), judged on the caller's
server-derived role (System Admin, supportive goal owner = `project_manager`, settings admin =
`pmo`, quorum = the collective required role). A decision may name `amount`, `currency` and a
claimed `delegation_role`; a claim above the derived role is refused, the band is enforced only
while the governance limits are on (off by default), and the result is audited with the decision.
While #3865 is unmerged `can_approve.basis` is `unavailable_until_3865` and the value is null.

A recorded decision is delivered through the unified notification engine (`notify_emit`, migration
4919, title dedupe, kind `pmo_stage_gate_decided`) to the System Admins, the linked goal owner and
the attached quorum voters, except the decider; personal notification preferences stay with the
notification gate.

## The decision door (`pmo_stage_gate_decide`)

Checked in this order: a signed-in actor; an active gate; the subject exists (a site must exist —
a project is recorded by reference, its identity comes from the PMO-01 portfolio structure); the
linked goal exists; the subject is not killed or complete; a passed gate is not decided again; a
`go` needs every earlier gate passed; the caller holds the decision right for the live type; a
gate with an attached quorum policy needs the quorum `approved` for a `go` and `rejected` for a
`kill`. Every decision needs the gate's entry evidence and a note of 3+ characters; a `go` also
needs the exit evidence. Decisions are append-only and audited (`pmo_stage_gate_decide`).

## Tables

- `pmo_stage_gate_definitions` — `gate_key` (PK), `sequence`, names, `portfolio_gate`,
  `entry_evidence` / `exit_evidence` (arrays of `{key, label_en, label_ar}`), `quorum_policy_id`
  (FK to `approval_quorum_policies`), `is_active`. Seeded: idea (1), business case (2), plan (3),
  execution (4), closure (5); idea, business case and closure are portfolio gates.
- `pmo_stage_gate_decisions` — `gate_key`, `subject_kind` (`project` | `site`), `subject_id`,
  `round`, `decision`, `goal_id` (FK to `goals`), `decided_by` / `decided_at`, `note`, `evidence`,
  `quorum_evaluation` snapshot. `UNIQUE (gate_key, subject_kind, subject_id, round)`.
- `pmo_maturity_levels` — levels 1–5: Initial, Repeatable, Defined, Managed, Optimizing, each
  with `criteria`.
- `pmo_maturity_assessments` — `subject_kind`, `subject_id`, `level` (FK), `assessed_by` /
  `assessed_at`, `note`, `evidence`.

All four are `keep` in `data_reset_plan` (governance config plus a decision audit trail). RLS is
definer-only, as in 9120.

## Settings

- `pmo.type` — seeded as the jsonb string `"controlling"` by PMO-13; this migration seeds
  the same row (`ON CONFLICT DO NOTHING`). No guarded-keys trigger is added for it: PMO-13 owns
  the key and its write door.
- `pmo.maturity` — `{"target_level": 3}`, guarded-keys triggers, written only through
  `admin_set_pmo_maturity` (settings edit for all regions, reason, step-up, If-Match, audited
  `pmo_maturity_update`).

## API (`src/pmo/`)

| Route | Door |
| --- | --- |
| `GET /pmo/stage-gates/settings` | Dashboard view; ETag |
| `PUT /pmo/stage-gates/settings/maturity` | Settings edit, reason, step-up, If-Match, audited |
| `POST /pmo/stage-gates/definitions` | Settings edit, audited |
| `GET /pmo/stage-gates/state?subject_kind&subject_id` | Dashboard view |
| `POST /pmo/stage-gates/decisions` | The SQL decision door (403 `action_forbidden` without the right) |
| `GET /pmo/stage-gates/decisions?subject_kind&subject_id` | Dashboard view |
| `GET /pmo/stage-gates/decision-rights?gate_key&subject_kind&subject_id&goal_id?` | Dashboard view |
| `GET /pmo/stage-gates/maturity?subject_kind&subject_id` | Dashboard view |
| `POST /pmo/stage-gates/maturity/assessments` | Settings edit, audited |

## Web

`StageGatesSettings` card in Settings > Workflow > Advanced operations, next to the quorum
policies the gates build on. It shows the live type read-only, the maturity target (editable),
the five gates with their evidence counts and quorum badge, and the ladder with the target
marked. Hooks in `src/api/stageGates.ts`; the gate decision UI on project/site pages belongs
with PMO-01 and will use the same hooks.

## Tests

- API `pmis/apps/api/test/pmo-stage-gates.test.ts`: settings seed, maturity PUT (428/412/422/200),
  decision order, evidence rules, hold/kill/terminal states, goal link + health, decision rights
  (admin may, viewer may not), definition validation, maturity assessment, quorum-backed gate with
  a gate-scoped quorum subject, live type behaviour (Controlling locks a passed gate and mandates
  exit evidence, Directive reopens a passed gate, Supportive treats exit evidence as guidance and
  notifies the goal owner, switching loses no decisions).
- Web `StageGatesSettings.test.tsx`: type, gates, ladder, target save with reason.

## Follow-ups (not in this PR)

- PMO-01 portfolio structure: project subjects are recorded by reference until it lands; the
  `project` subject kind then resolves against the portfolio table.
- The gate decision UI on project/site pages (PMO-01) will use `useStageGateState`,
  `useDecideStageGate`, `useStageGateDecisionRights` and `useAssessStageGateMaturity`.
- `schema.d.ts` is hand-updated in the exact openapi-typescript v7 shape; `gen:api` must confirm
  it in CI (no local build runs in this environment).

## Governance limits + orchestration emitter (P4/P5)

A `go` decision whose evidence names `amount`/`currency`/`delegation_role`, a deviation (`cost_deviation_pct`, `schedule_deviation_days`, `scope_deviation_pct`, `benefit_deviation_pct`) or `risk_exposure`/`reserve_pct` is checked through the #3865 limits doors when present (enforcement OFF by default; kill/hold/recycle never blocked). Recorded decisions emit `pmo/gate_decided` to the #3471 orchestration intake with canonical `occurrence_key` `gate-decision:<id>` when that door exists (intake OFF = no-op). Both seams are merge-order guarded.
