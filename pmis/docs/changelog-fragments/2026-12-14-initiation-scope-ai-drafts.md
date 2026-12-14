# Initiation scope/requirements + AI creation drafts (#3873)

Project initiation in #3873 gains the versioned scope statement with
explicit exclusions and requirements traced to WBS package/phase
with source and acceptance, plus AI-assisted creation drafts for
Task/Milestone/Workflow/WBS/Sequence: chosen placement, values,
attributes, relations, owner, dates, dependencies, evidence and
sources with a field-level diff, review/edit/undo before approval,
approve/reject under a role and permission matrix, idempotency and
audit, and no commitment, sending or activation before an
authorized approval. Workflow definition, approval and publishing
stay separate on the existing engine. Exposed as wbs21 operations
`initiation-scope` and `ai-creation-draft`; no migration, no new
permission key, no completion claim.

Completion pass: the actor, role and approver are server-derived from
the signed-in user and their real grants (no body-supplied identity,
no fabricated reviewer/approver or grant), a WBS draft names its
parent relation, values/relations/assignees ride in the proposal and
diff, `ai_draft` is documented in OpenAPI, and `ai48_notify` carries
an explicit caller check.

Gap completion in the same carrier: persisted multi-step draft
sessions across requests (session record, expectedVersion conflict,
per-step idempotency, named participants, audit step log, outbox
notices, migration 12074), the visual diff review screen on the WBS
completion surface, and live generation through the one existing
AiInterface only (cited sources, plain refusal while AI is absent
or off, draft only). No new PR, no new permission key, no parallel
engine, no completion claim.
