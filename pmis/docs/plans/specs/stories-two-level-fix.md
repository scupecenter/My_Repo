# Stories: workflow and matrix match the two-level model

Docs only; no API, contract, migration or behaviour change.

`docs/spec/stories-workflow.md` and `docs/spec/stories-matrix.md` still described three levels (Entry, Review, Approve) with a per-stage level count. The recorded decision of 2026-11-01 is two fixed levels: L1 Data Entry and L2 Data Reviewer & Approver (HANDOVER.md, migrations 0032 and 0035; L2 is cell level 3 and the middle cell is unused).

Changes:
- WF-01 now describes L1 submit, L2 approval; the "3 levels by default / 2 or 1 configurable" text is removed.
- WF-04 self-skip: the same person holds L1 and L2, so L2 is skipped and the audit row says "level skipped: same holder" (the text the engine writes).
- WF-06 reject: L2 returns the task to L1 with a note (the Review step is gone).
- WF-08, WF-10: L2 and L1 wording.
- MX-01, MX-02b, MX-06: L1 and L2 cells; MX-05 states the two levels are fixed.

Checked against: HANDOVER.md line 8, migration 0035_two_levels_fix, migration 0015_workflow_engine (auto_skip step text).
