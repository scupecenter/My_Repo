# Initiation scope/requirements + AI creation drafts (#3873)

Project initiation in #3873 gains the versioned scope statement with
explicit exclusions and requirements traced to WBS package/phase
with source and acceptance, plus AI-assisted creation drafts for
Task/Milestone/Workflow/Sequence: chosen placement, values,
attributes, relations, owner, dates, dependencies, evidence and
sources with a field-level diff, review/edit/undo before approval,
approve/reject under a role and permission matrix, idempotency and
audit, and no commitment, sending or activation before an
authorized approval. Workflow definition, approval and publishing
stay separate on the existing engine. Exposed as wbs21 operations
`initiation-scope` and `ai-creation-draft`; no migration, no new
permission key, no completion claim.
