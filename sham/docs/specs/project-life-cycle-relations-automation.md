# Project Life Cycle — relations, triggers, full automation

Carrier: #3916 (PLC core/automation). Rule core:
`sham/apps/api/src/pmo-path/plc-relations-automation.ts`; tests:
`sham/apps/api/test/plc-relations-automation.test.ts`. Notification
half: #3889 `plc-notification-contract.ts`. Ask draft half: #3799
`plc-ask-draft-contract.ts`.

Items: PLC-074..078 (relations), PLC-081 (loop prevention), PLC-084
(draft trigger), PLC-085 (submit/decision trigger), PLC-087..091
(milestone/task, tolerance, revocation, sync, AI triggers),
PLC-092..100 (full automation), PLC-102..105 (rule governance).
PLC-079/080/082/083/086/101 remain the event contract in this carrier.

Binding guards: one root event, no duplicates (deterministic dedupe /
idempotency keys); AI is proposal/Diff/draft only and never official,
approving, activating or external; no external write in the first
release (external data stages, verifies, proposes a Diff); silence or
an expired deadline is never approval and never execution; approval
never activates. Every plan executes through the one existing door for
its concern — no parallel engine, queue or dedupe store.
