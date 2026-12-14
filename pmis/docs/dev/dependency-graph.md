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
| `summary.md` | Counts and the most-depended-upon modules. |

CI (`.github/workflows/dependency-graph.yml`) runs the same command on
changes under `pmis/apps/api/src/` or `pmis/apps/web/src/`, publishes
`summary.md` on the run page, and uploads the generated folder as the
`dependency-graph` artifact.

Report-only: circular or unresolvable imports are warnings in the summary,
never a build failure. The graph informs organisation and repair
decisions; it does not gate merges.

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
