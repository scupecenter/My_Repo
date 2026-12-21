# Workflow observability and knowledge governance

- Workflow observability (`workflow.observability`, off by default): one read-only analysis over workflow/automation runs — stuck runs, SLA risk, the bottleneck step, per-step failure rate and p95 duration as prioritized findings. Execution stays with the workflow and orchestration engines; nothing is transitioned or written.
- Knowledge governance (`knowledge.governance`, off by default): one prioritized governance queue over the wiki and lessons — assign owner, re-verify, link orphan, resolve duplicate title, review unapproved lesson. Ownership, verification stamps, history and the stale list stay with their existing owners; nothing is edited, approved or deleted.
- Complete settings for both: an admin only chooses, activates and adds data. While off, behaviour is exactly as before.
- Completion: per-instance trace (trigger, steps, waits, errors) and a safe-replay decision (failed only, attempts-capped, stable idempotency key, never over a committed non-idempotent side effect; replay off by default).
