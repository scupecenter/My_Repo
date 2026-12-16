# Dependency graph tools

`dependency-cruiser` and `Madge` as dev tools, so the relations between
modules are a drawn map instead of a guess before any change.

## Run

```bash
cd pmis/tools/depgraph
npm ci
npm run graph
```

Outputs land in `pmis/docs/dev/dependency-graph/`:

| File | What it is |
|---|---|
| `api.mmd`, `web.mmd` | Mermaid diagram, collapsed to the top-level folder under each `src/`. |
| `api.json`, `web.json` | Full dependency-cruiser graph, every module and relation. |
| `madge-api.json`, `madge-web.json` | Madge circular chains and orphan modules. |
| `summary.md` | Counts and the most-depended-upon modules. |

CI runs the same command in `.github/workflows/dependency-graph.yml` and
uploads the generated folder as the `dependency-graph` artifact.

Report-only: circular or unresolvable imports are warnings in the summary,
never a build failure. The graph informs organisation and repair decisions;
it does not gate merges.
