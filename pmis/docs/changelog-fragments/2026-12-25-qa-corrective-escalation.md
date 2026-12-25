# QA corrective escalation (999713)

- An approved critical `quality` NCR/Snag (not closed) opens one entry `corrective_work_orders` draft linked by `defect_record_id`, notifies independent `QA_ASSURANCE` holders (creator/approver excluded) through central notifications, raises one `steering_submissions` row in the existing project-board/global committee under `governance.authority_matrix`, and emits one deduped `quality/qa_critical_violation` Outbox event.
- Folded into the existing `outbound_on_register_record()` trigger function: no new table, committee, engine or trigger. Settings in `register_definitions.rules.corrective_escalation`. Merge after #4405 (QA_ASSURANCE seed); independent of the #4412 -> #4413 -> #4415 stack.
