# Architecture decision records

The architecture reference of the product is the C4 model
(`pmis/docs/architecture/c4/workspace.dsl`, introduced with the Structurizr/C4
quality gate) together with [`ARCHITECTURE.md`](../../../ARCHITECTURE.md) at the
repository root. Decisions that change a project rule are recorded here as
ADRs; a project rule changes only through an ADR. Every ADR file in this
folder must be listed in the index below in the same pull request that adds
it — `pmis/tools/quality/check-architecture-docs.mjs` fails CI otherwise
(C4-20261215-21).

## Index

| ADR | Decision |
|---|---|
| [0001](0001-stack-and-monorepo.md) | Stack and monorepo layout |
| [0002](../security/0002-authentication.md) | Authentication |
| [0003](../security/0003-authorization.md) | Authorization: assignments, the permission grid, region RLS and DB defence in depth |
| [0004](0004-workflow-engine.md) | Workflow engine: a state machine driven by the matrix |
| [0005](0005-template-versioning-and-import.md) | Template versioning and import |
| [0006](0006-audit-and-system-logs.md) | The Audit Log and the System Log |
| [0007](0007-configuration-versioning.md) | Configuration versioning and snapshot-on-open |
| [0008](0008-file-storage.md) | File storage (MinIO) |
| [0009](0009-configurable-metadata.md) | Configurable metadata: custom fields, task definitions, roles and warehouse items |
| [0010](0010-versioned-workflow-definition.md) | Versioned workflow definition (milestones, gates, stage membership) |
| [0011](0011-contract-v0.2.md) | Contract v0.2 (additive extension for the web mock phase) |
| [0012](0012-local-sign-in.md) | Local sign-in with a password (now), Microsoft 365 later |
| [0013](0013-messages-and-announcements.md) | Messages between employees and their managers, and announcements with an answer |
| [0014](0014-two-factor-totp.md) | Two-factor authentication (TOTP) for local accounts |
| [0015](0015-gate-date-conditions.md) | Gate date from all conditions, gate history and effective-date suspensions |
| [0016](0016-report-center.md) | Report Center |
| [0017](0017-companies-page.md) | Companies page |
| [0018](0018-delivery-process.md) | Delivery process |
| [12871](12871-specialist-surfaces.md) | Specialist PMO surfaces (PMO-25) |
| [P0 gate](P0-gate-report.md) | P0 gate report: Foundations |
