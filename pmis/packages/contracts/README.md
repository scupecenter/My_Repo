# @sham/contracts

Shared definitions of engine package H (migrations 9930-9934): search normalisation and
LIKE escaping, scoring bands and weighted evaluation, contract schemas with generated
OpenAPI fragments, database CHECK expressions and enum lists, the label resolver and
bilingual-name fallback, and attachment profile checks.

The database function families are the runtime core (`search_engine_query`,
`score_evaluate`, `contract_validate`, `label_resolve`, `attachment_register`); this package
is the client twin with identical semantics for web, mobile and Connect, so a rule changed
once is changed everywhere. Web consumes it through `apps/web/src/lib/engines.ts`; mobile
(#3360) and Connect consume the same package and the `/engines` API door as a handoff, with
no label, validation or scoring copy of their own.

## Shared twins (`src/shared/`)

Fifteen pure shared modules (ask rules and bundle types, automation-suite
types, contract-lifecycle, report-calendar, meetings and wiki types,
quality-CAPA rules, UI preference options, the CPM graph engine, link-url
parsing, QR label rules, and the report library and template definitions,
and the system identifier) live here as the single source, so the web app
imports the shared package and never the API tree (C4-20261215-07). The API
tree receives generated copies at install/build time
(`pmis/tools/checks/sync-contracts-shared.mjs`, run by the api postinstall);
those copies are gitignored, never edited and never committed, so a rule
changed here is changed everywhere and the installed API `dist/` layout is
unchanged. The architecture gate (`pmis/tools/quality/architecture/`) and
the engines guard fail if a canonical module goes missing, a generated copy
drifts, or a generated copy stops being gitignored.
