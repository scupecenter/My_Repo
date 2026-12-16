# Budget, reserve and unified governance layers (#3914)

Persisted budget register (base estimate, contingency and management
reserve, named funding, committed/actual/forecast) with append-only
idempotent reserve drawdowns gated by the existing tolerance caps and
governance decision, plus portfolio/programme/project/stage/gate layers
unified over the one stored decision quorum (amount ceilings, quorum
floors, external quorum areas referenced as a contract only). Migration
12078 expanded in place, mirror byte-identical.
