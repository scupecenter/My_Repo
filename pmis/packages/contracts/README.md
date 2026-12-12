# @sham/contracts

Shared definitions of engine package H (migrations 10710-10714): search normalisation and
LIKE escaping, scoring bands and weighted evaluation, contract schemas with generated
OpenAPI fragments, database CHECK expressions and enum lists, the label resolver and
bilingual-name fallback, and attachment profile checks.

The database function families are the runtime core (`search_engine_query`,
`score_evaluate`, `contract_validate`, `label_resolve`, `attachment_register`); this package
is the client twin with identical semantics for web, mobile and Connect, so a rule changed
once is changed everywhere. Web consumes it through `apps/web/src/lib/engines.ts`; mobile
(#3360) and Connect consume the same package and the `/engines` API door as a handoff, with
no label, validation or scoring copy of their own.
