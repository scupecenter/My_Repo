# Dependency graph

The module relations of the API and web source trees, drawn by
`dependency-cruiser` and `Madge` (dev tools in `pmis/tools/depgraph/`), so
the effect of a change is visible before the change is made: what depends
on what, which chains are circular, and which modules nothing reaches.

## Regenerate

```bash
cd pmis/tools/depgraph
npm ci
npm run graph
```

This writes into `pmis/docs/dev/dependency-graph/`:

| File | What it is |
|---|---|
| `api.mmd`, `web.mmd` | Mermaid diagram, collapsed to the top-level folder under each `src/`. |
| `api.json`, `web.json` | Full dependency-cruiser graph, every module and relation. |
| `madge-api.json`, `madge-web.json` | Madge circular chains and orphan modules. |
| `summary.md` | Counts, numbered circular chains, real orphans, two-way folder pairs, web/API route counts with duplicates, and the most-depended-upon modules. |

CI (`.github/workflows/dependency-graph.yml`) runs the same command on
changes under `pmis/apps/api/src/` or `pmis/apps/web/src/`, publishes
`summary.md` on the run page, and uploads the generated folder as the
`dependency-graph` artifact.

Existing findings are a shrink-only baseline measured 2026-12-14 on main
(10 circular chains, 13 real orphans excluding tests and entry points,
0 broken internal imports): the run fails only when a new circular chain,
a new real orphan, or a broken internal import appears above the baseline.
Unresolvable imports are classified in the summary as external packages,
generated files (Prisma client, API schema), or broken internal imports;
only the last kind is a defect, because the graph job installs only the
graph tools, not the app dependencies or generated clients. Lower the
baseline in `generate.mjs` as findings are fixed; never raise it.

## Measured shape on main, 2026-12-14

- API: 716 modules, 4,873 relations, 103 top-level feature folders,
  3 circular chains, 12 real orphans, 27 two-way folder pairs.
- Web: 1,792 modules, 11,488 relations, 7 circular chains, 1 real orphan
  (`components/DashViewMenu.tsx`), 13 two-way folder pairs.
- Routes: 114 web route literals (112 unique; `change-password` and `*`
  each appear in two route trees), 1,378 OpenAPI paths (all unique,
  0 duplicate shapes) and 1,748 operations. Largest API segment:
  `settings` with 299 paths, then `pmo` 70 and `registers` 68.
- Direction target: one-way flow (web pages -> components -> lib -> api;
  PMO reads PMIS, PMIS reads workflow engines), with every two-way pair
  and circular chain a numbered finding in `summary.md` to shrink to 0.

## Shape of the tree the graph covers

```mermaid
flowchart TD
  R["pmis"] --> API["apps/api/src"]
  R --> WEB["apps/web/src"]
  R --> TOOLS["tools/depgraph"]
  TOOLS --> OUT["docs/dev/dependency-graph"]
  API --> OUT
  WEB --> OUT
```
