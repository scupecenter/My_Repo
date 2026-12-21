# PLC task context + Sequence preview (#3873)

PLC-031 task-origin context inheritance (stage/package/template/
milestone/gate condition, cross-project refused, disagreeing
explicit values stop the save) joins the PLC WBS/Sequence rules,
and PLC-031/034/035/036 gain a compute-only API preview surface on
the existing pmo-wbs carrier:
`POST /pmo-wbs/{site_id}/plc/task-context-preview` and
`POST /pmo-wbs/{site_id}/plc/sequence-preview` (FS/SS/FF/SF,
lag/lead, calendar/timezone, date constraints, cycle refusal,
isolated/unreachable/ownerless report, critical path + float).
The permission-filtered site tree read runs first; nothing is
written. No new PR, closure, force, table, migration or permission
key. No completion claim: SQL-door enforcement, web/mobile
surfaces, checking, exact-head audit and merging remain owed;
PLC acceptance stays 0/72.
