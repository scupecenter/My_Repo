# Architecture conformance, audit items 12-21

Gate: `sham/tools/quality/architecture/architecture-conformance.mjs`, run by
`check-architecture.mjs` on every CI run; tests beside it
(`architecture-conformance.test.mjs`, node:test, no dependencies).
Registers are PMO-layer: one register, two perspectives — PMO sees all
authorized projects, a project sees only its own rows, no second register.

| # | Item | Single owner | Evidence (merged / open carrier) | Bound |
|---|---|---|---|---|
| 12 | Monolith boundaries | architecture gate | merged: check-architecture.mjs, shrink-only baseline | app.module ceiling, web->api ban, PMO->engines->DB |
| 13 | Engine duplication | engines hub | merged: engine_registry, one owner per concern | duplicate/missing engine blocks |
| 14 | Double registers | central registers (PMO) | open #4068 one register, two perspectives | 1 register, 2 perspectives, no leakage |
| 15 | Three-layer logic + mirror | architecture gate | merged: contract/web/api/db, SQL + shared-twin mirrors byte-identical | mirror drift fails CI |
| 16 | Multiple settings | settings registry | merged: one registry, one read door, one write door | no second store/catalogue |
| 17 | Fragmented automation | automation registry (PMO) | merged: automation centre, registry 9672, job gate | one registry, one gate |
| 18 | Single operation | worker job gate | merged: PROCESS_ROLE=worker + job registry; remainder below | one pass per code |
| 19 | Fingerprint license | signed license | merged: Ed25519 9968 + key fingerprint; open #4067 vendor key in Settings; remainder below | mismatch refuses new use, no kill-key |
| 20 | Performance at thousands | api-perf + ops limits | merged: parseLimit 1..200, ops.limits caps, api-perf budgets/N+1, perf budgets | every list bounded |
| 21 | External monitoring | observability registry | merged: guard 9943, System Health, integration-hub monitoring; remainder below | payload = status/version/uptime only |

## Precise remainders (runtime doors, existing carriers)

- 18: wire `singleOperationKey(code)` to `pg_try_advisory_xact_lock` in the
  worker scheduled-pass door so two worker processes cannot run one code.
- 19: add `installation_fingerprint` to the signed payload in #4067; on
  mismatch refuse new seats/modules only (`licenseFingerprintDecision`),
  existing use and the protection screen keep working.
- 21: settings-activated outbound heartbeat (URL + interval, off by
  default) sending `externalMonitorPayload` only; no secrets, no record data.

Nothing here rebuilds merged work; the gate only makes regressions fail.
