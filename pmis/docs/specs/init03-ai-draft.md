# INIT-03 + INIT-AI: AI drafts inside the project (carrier #3873)

Master PLC INIT-03 / INIT-AI, decision 317, role corrections
decisions 318-320. Total 429 unchanged; 0 new PR.

Status: draft contract + preview wiring landed in this carrier.
Scope/WBS/Tasks/Milestones/Sequence/Workflow/Baseline already live
here (`plc-wbs-sequence-rules.ts`, `plc-wbs-assignment.ts`, migrations
9648/9921) and are not rebuilt. Stored role-assignment resolution,
settings screen, web/mobile draft surface, OpenAPI schema refresh,
checking, exact-head audit and merging remain owed. No completion,
merge or operational-acceptance claim.

## What landed

- `pmis/apps/api/src/pmo-wbs/init03-ai-draft.rules.ts` (pure):
  - Role model 318-320: Users Admin, committee + chair,
    Executive/Sponsor per project (several, one primary, deputy),
    PMO, PM, engineers, quality, finance, acceptance, operations,
    contractor; scope by project/stage/Work Package and per-action
    permissions that settings only narrow. PRINCE2: one Board
    Executive owns the Business Case, Senior User owns benefits and
    acceptance, Senior Supplier owns feasibility/resources/quality,
    PM inside Stage Tolerances, team inside Work Packages. Sponsor
    signs the Charter and delegates to the PM; the primary Sponsor
    is the Executive. PMO controlling is above the PM and never
    overrides Sponsor/Board or independent acceptance.
  - AI draft assessment for task / milestone / WBS node / sequence
    link / workflow transition: place, values, attributes,
    relations, owner, assignees, dates, dependencies, sources,
    confidence and a before/after Diff. The actor is the requesting
    user; membership, permission and scope are the user's own and
    are never widened. Milestones need independent verification
    criteria and verifier; a frozen baseline is touched only
    through an approved change (#3915); sourceless items state low
    confidence, never a guess.
  - Human Review/Approve gate with separated requester, reviewer
    and approver; PM approves only inside Stage Tolerances, beyond
    them Sponsor/Executive/committee chair. AI can never approve,
    send, publish or activate — those flags are locked off and are
    not settings.
  - Settings with locked guards, triggers, automation (notify
    reviewers, recalculate critical path/milestone/gate/PMO
    Dashboard) and a Dashboard payload. Official entry after human
    approval goes through the existing WBS/dependency/workflow
    saves; no second editor and no parallel draft engine.
- Preview wiring: optional `ai_draft` on the existing
  `POST /pmo-wbs/{site_id}/plc/sequence-preview` (compute only,
  writes nothing, actor = authenticated user). Assignments in the
  preview are caller context; official entry re-resolves stored
  assignments.
- Tests: `pmis/apps/api/test/init03-ai-draft.test.ts` (pure).
