# Initiation stakeholder/configuration context (#3915)

Project initiation in #3915 gains the stakeholder/communications
context bound to project and initiation phase (engagement strategy,
owner, channel, cadence, decision rights; communications planned
only until an authorized release), configuration management
(versioned, owned, related items superseded by new versions, never
edited in place), and the justified change request with scope
in/out, full PLC-072 impact assessment, affected configuration
items, declared triggers/automation under locked settings guards,
and approval creating the next baseline version while keeping the
previous. Exposed as the compute-only
`POST /pmo-features/initiation/context-assess` door gated by the
stored settings; no migration, no new permission key, no
completion claim.

Completion pass: the assessment returns relations, declared/fired
triggers under the stored settings, approval evaluation with the
decider taken from the signed-in user and a real approve grant, AI
drafting only within the requesting user's permissions (never
approve/release/send), and a PMO Dashboard payload; web client hook
and OpenAPI paths for this door and `plc-change/assess` added.

Gap completion: live apply through the existing 9692/9697 and ai48
doors (stakeholders, communication plan/items, configuration items
superseded on approval, change decision with requester separation,
baseline re-freeze and plan activation under the stored automation
settings, idempotent receipt, undo before decision), communication
release with notices through the ai48 outbox into the unified
notification centre, and the `/pmo/initiation` surface linked from
PMO. AI proposals apply as drafts only; no new PR, no migration, no
new permission key, no completion claim.
