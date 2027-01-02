# AI governed actions: proposal-only model, confirmed execution by a separate executor

- The AI only ever produces a structured action proposal:
  `can_execute=false` stays hard in the governance code and as a database
  CHECK constraint. Proposals live in the existing `ai_write_requests`
  table, extended additively by migration `999992_ai_governed_actions`
  (byte-identical mirror in `db/sql/`; reservation row 999992 in
  `docs/reference/migration-reservations.md`) — no parallel proposal table
  and no second engine. Row-level security is enabled and forced.
- The action registry holds 11 typed capabilities, each mapped to a
  capability-registry layer/capability pair: 4 low-risk reversible
  (`ticket.classify`, `record.add_tag`, `draft.save_internal`,
  `reminder.create_self`), 4 medium-risk reversible
  (`task.create_draft`, `change_control.create_draft`,
  `meeting.extract_action_items`, `notification.send_internal_draft`),
  and 3 proposal-only change-control capabilities
  (`change_control.impact_evaluation`, `change_control.risk_review`,
  `change_control.governance_memo`) that never run an effect. Payloads
  are strict schemas; citations are mandatory and the payload carries
  the ETag version where relevant.
- Execution modes are per capability: `suggest_only` (the shipped
  default), `confirm_to_run`, and `auto_low_risk`. Auto is limited to
  low-risk reversible capabilities on the allowlist and inside the
  per-user, per-project, global-daily and per-user-hourly caps; medium
  capabilities clamp to `confirm_to_run`. A kill switch, environment
  lock, cost cap or circuit stop returns a proposal to `suggest_only`
  instead of running it.
- Settings are Settings Key Matrix keys under `ai.actions.*` (enabled,
  per-capability modes, auto allowlist, caps, proposal TTL 24 hours,
  undo window 60 minutes), saved only through the `admin_save_setting`
  owner door with a mandatory reason. Shipped defaults: everything off,
  `suggest_only`, empty allowlist.
- Hard-deny surfaces — baseline, approvals, steering and what-if apply,
  finance, procurement, contracts, purchase/work orders and payment
  certificates, financial advances, three-way match, invoices,
  roles/users/authority, support access, the updater, delete, bulk,
  export and external send, plus guest and external-party roles
  including `CONTRACTOR_TEAM_LEADER` — are refused in code with 403 and
  an immutable audit row. No setting can widen them.
- A separate proposal executor, independent of the AI, claims confirmed
  or auto-eligible proposals from the durable-job outbox and rechecks
  hard-deny, external-party status, the capability registry,
  permissions, kill switch/mode/caps/environment lock, TTL and the
  payload ETag before running the effect through the existing services
  as the acting user in the named project, under forced row-level
  security. A policy stop releases the proposal back to `suggest_only`;
  it is never run silently and never marked failed for being stopped.
- Doors (`/ai/actions/*`, in the OpenAPI contract): state, list and
  create proposals, confirm, edit before execution (the original
  payload stays immutable; the edit is stored separately), reject,
  undo inside the undo window, the admin/reviewer audit log, and
  governance settings read/save with version and edit rights. Proposal
  rows carry the card fields (title, risk, mode, changes, citations,
  undo deadline). Create, confirm and undo accept idempotency keys.
- Web: an AI Actions tab with proposal cards (title, risk badge,
  before/after, source, citations, expiry; edit, approve-and-run,
  reject with optional reason, undo), an actions log tab, and a
  governance settings screen (off by default; auto closed for medium
  capabilities), with English and Arabic strings.
- Tests: `ai-actions.test.ts` (registry shape, hard-deny 403 + audit,
  defaults/modes/caps, production wiring, edit/log/settings contract)
  and `AiActions.test.tsx` (card, log and settings screens, including
  Arabic RTL rendering).
