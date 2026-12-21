# INIT-07 governance links for INIT-03 (carrier #3915)

Master PLC INIT-03 / INIT-07 / INIT-AI, decision 317, role
corrections decisions 318-320. Total 429 unchanged; 0 new PR.

Status: link contract + assess wiring landed in this carrier.
Change control (9692), stakeholders (9697), governance (9922) and
the PLC change/feasibility assess door already live here and are not
rebuilt. Stored role-assignment resolution, settings screen,
web/mobile surface, OpenAPI schema refresh, checking, exact-head
audit and merging remain owed. No completion, merge or
operational-acceptance claim.

## What landed

- `sham/apps/api/src/pmo-features/init07-governance-links.rules.ts`
  (pure):
  - Role model 318-320: Users Admin, committee + chair,
    Executive/Sponsor per project (several, one primary, deputy),
    PMO, PM, engineers, quality, finance, acceptance, operations,
    contractor, scoped by project/stage/Work Package. PRINCE2: one
    Board Executive owns the Business Case, Senior User owns
    benefits and acceptance, Senior Supplier owns
    feasibility/resources/quality, PM inside Stage Tolerances, team
    inside Work Packages. Sponsor signs the Charter and delegates
    to the PM; the primary Sponsor is the Executive. PMO
    controlling is above the PM and never overrides Sponsor/Board
    or independent acceptance.
  - For an INIT-03 plan change (scope/WBS/task/milestone/sequence/
    workflow/baseline): affected items with owners, stakeholder
    links (affected owners plus Senior User, Senior Supplier,
    quality, finance, acceptance, operations as the impact
    touches them) notified once per person, and the governance
    decision body by tolerance — PM inside Stage Tolerances, Board
    beyond them, committee above Board tolerance. A frozen
    baseline or acceptance impact always leaves the PM; the
    requester never decides their own change.
  - Settings with locked guards (stakeholder links, governance
    decision, notify-once), triggers, automation (recalculate
    critical path/milestone/gate/PMO Dashboard; new baseline only
    on approved change, previous retained) and a Dashboard payload.
  - AI may draft the link proposal with the requesting user's own
    permissions, membership and scope; AI never approves, sends,
    publishes or activates.
- Assess wiring: optional `init07_links` on the existing
  `POST /pmo-features/plc-change/assess`, gated by the same stored
  change_control settings (enabled/kill switch) plus stored init07
  tolerances. Compute only; nothing is written and no baseline is
  created here.
- Tests: `sham/apps/api/test/init07-governance-links.test.ts` (pure).
