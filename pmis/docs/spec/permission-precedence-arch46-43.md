# ARCH46-20261221-43 — Permission precedence (declared)

One declared order for overlapping permission sources, implemented as
executable rules in `pmis/apps/api/src/access/permission-precedence.rules.ts`
with tests in `pmis/apps/api/test/permission-precedence.test.ts`.
Database resolvers stay authoritative; this layer only narrows/explains.

Precedence: explicit deny > project fence (project perspective = own
project only; PMO = authorized projects only) > region fence > active
scoped delegation > role/profile matrix > system admin > default deny.
Expired/inactive/out-of-scope delegations are ignored. Settings key
`permission.precedence`: fences cannot be disabled, unknown keys rejected,
`delegationBeforeRole` and `explainInAudit` configurable. Every decision
returns source, reason and trace for audit/UI explanation.
