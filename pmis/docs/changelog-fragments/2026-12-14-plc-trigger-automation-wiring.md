# PLC trigger/automation wiring (PLC-079..PLC-105, carrier #3916)

The trigger and full-automation rules already in this carrier
(`plc-event-contract.ts`, `plc-relations-automation.ts`) gain their
API surface: `GET /pmo/plc/automation` (numbered reference),
`POST /pmo/plc/automation/event/preview` (one confirmed event,
deterministic idempotency, dry-run simulation, compensation),
`POST /pmo/plc/automation/trigger/plan` (PLC-081/084/085/087..091)
and `POST /pmo/plc/automation/plan` (PLC-092..100, PLC-102..105).
All compute-only: plans and decisions, no writes, no parallel
engine, no new table, migration or permission key. Approval never
activates, AI stays proposal/internal-draft only, and no impactful
external write exists in the first release. OpenAPI, spec and
pure-rule tests included. Stored settings/records, web/mobile
surfaces, live transition wiring, checking, audit and merging
remain owed; no completion claim.
