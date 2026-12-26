# AI deterministic rules, ProposalExecutor, and the three queue paths (item 22)

## Deterministic rule surfaces — not execution engines

`ai-design48`, `ai-governance52`, and `ai-qal22` are deterministic rule
surfaces. Their dispatch functions compute verdicts, drafts, checks and
proposals from stored settings and caller-scoped records. They are not
independent execution engines:

- They never call a model on their own authority and never execute a
  business write proposed by AI.
- Their persisted records are their own surface records (drafts, checks,
  proposals, audit), written through the shared design48 surface doors
  under the caller's grants — not business-record writes.
- Any write that originates from an AI proposal (task, decision, report,
  data edit, notification, external send) is only a proposal here. It
  becomes a real write solely through `ProposalExecutor`
  (`AiActionsExecutorService`, `src/ai/ai-actions-executor.service.ts`)
  after human confirmation/approval (HITL). `can_execute` stays `false`
  on every Ask/AI surface; no rule surface can flip it.

## ProposalExecutor is the sole proposal-write path

`ai-actions.service.ts` enqueues confirmed or auto-eligible proposals on
the durable-job outbox; it never executes inline. `ProposalExecutor`
claims those jobs and performs the write under the approver's authority,
with audit. No other service may perform a proposal-originated write:
rule surfaces propose, `ProposalExecutor` executes, humans approve.

### Ask convert is proposal storage, not execution

`POST /ai/ask/convert` calls `ai_ask_proposal_add`, which only stores a
proposed task / report / decision in the ask session state and returns
`execution_status: "proposed"` with `can_execute: false`. It creates no
task, report or decision, enqueues no job and executes nothing, so it is
not a second write path beside `ProposalExecutor`. The real creation
stays with its own domain door, permission and approval; where the
proposal is a governed AI action, it becomes a real write solely through
`ProposalExecutor` after human approval, exactly as above.

## The three queue paths and their boundaries

| Path | Owner | Carries | Never carries |
|---|---|---|---|
| `automation_event_outbox` | Automation tower (`automation_emit_event` is the only emit door; dedupe by canonical occurrence key) | Internal automation events/flows, gated by `automation.orchestration` settings (OFF by default) | AI proposal writes; external ERP/integration payloads |
| `integration_outbox` | Integration layer | Outbound external integration/ERP messages | Internal automation events; AI proposal writes |
| `durable_jobs` | Jobs runtime | Background jobs, including confirmed AI proposals executed by `ProposalExecutor` | Automation flow dispatch (that is `automation_event_outbox`); integration delivery |

Rules:

1. One event, one queue, one canonical dedupe key. The same occurrence
   must never be emitted into two paths or under two dedupe keys.
2. Direct inserts into `automation_event_outbox` bypassing
   `automation_emit_event` are forbidden; the emit door enforces the
   OFF-by-default orchestration gates and dedupe.
3. A consumer only drains its own path. In particular the generic
   automation drain must never consume chain-owned rows, and
   `ProposalExecutor` only claims proposal jobs from `durable_jobs`.
4. OFF means off: with a gate disabled, nothing is enqueued for later
   surprise execution and no audit marker is written that would make a
   later legitimate emit look like a duplicate.
