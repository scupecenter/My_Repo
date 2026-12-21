# PLC <-> WBS assignment contract (carrier #3873)

#3873 owns WBS, dependencies and Workflow linking; PLC (#3916) owns the
stage and the project life-cycle copy. This contract binds a task or
milestone to exactly one stage of its own project copy and exactly one
WBS package of the same project. Cross-project packages, stages outside
the frozen copy version, and packages planned under a different stage are
refused with the conflict named; nothing is moved silently. Operational
go-live and technical acceptance are different milestone kinds. No second
WBS editor, no parallel tree. Proof:
`sham/apps/api/test/plc-wbs-assignment.test.ts` (pure). SQL-door
enforcement against stored rows follows in this carrier in waves, gated
on full green CI and exact-head audit PASS. No completion claim.
