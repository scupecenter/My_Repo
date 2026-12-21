# C4 high architecture gate (2026-12-15)

Corrected the ARCHITECTURE.md snapshot and removed the phantom queue/cache
claim, moved the twelve web-to-API shared imports onto byte-identical twins
in the shared contracts package, regenerated the web OpenAPI schema to path
parity, and added a shrink-only architecture gate covering the root-module
import ceiling, raw SQL outside db/engines, PMO-to-database direction,
unresolved imports, and contract/schema parity. PMO carrier ownership,
programme optionality, and the contract union-merge order are recorded in
sham/docs/architecture/pmo-ownership-and-contract-order.md.
