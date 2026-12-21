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

Thirteen pure shared modules (ask rules and bundle types, contract-lifecycle,
report-calendar, meetings and wiki types, quality-CAPA rules, UI preference
options, the CPM graph engine, link-url parsing, and the report library and
template definitions, and the system identifier) are mirrored here byte-identical from their API sources
so the web app imports the shared package and never the API tree
(C4-20261215-07). The API source stays canonical until the API build can
import this package directly without changing the installed `dist/` layout;
the architecture gate (`sham/tools/quality/architecture/`) fails on any drift
between a twin and its source, exactly like the SQL mirrors.
