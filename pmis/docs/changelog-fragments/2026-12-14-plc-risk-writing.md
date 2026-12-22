## 2026-12-14 — Project life-cycle risk write doors, their stored settings, and their screen

- Stored settings `pmo.risk.plc` with nine explicit keys: the AI, external-read, export, sensitive-export, and contract-notification doors are closed by default, saving requires an admin right, a reason, optimistic locking, and audit, and unknown keys are refused.
- Life-cycle risk links, gate exceptions, and their events are kept under forced row rules, and writing rechecks the current right, the stored key, and the row version at apply time; a realized risk becomes an issue once, with its original link, closure has verification separate from resolution, a critical residual risk keeps the issue open, and there is no exception for safety or technical acceptance.
- The life-cycle risk doors card on the Risks page shows the stored keys and the links with the project context, life-cycle version, phase, work package, and residual risk.
