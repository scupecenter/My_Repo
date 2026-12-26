# C4 architecture model (Structurizr)

`workspace.dsl` is the living C4 model of the Telecom Asset Lifecycle
Management (ALM) Platform, built for telecom only: Steering Committee,
Portfolio Management, Direct Projects or optional Programs, PMO &
Governance, Project Delivery (PMIS), Asset Handover & Custody, and
Operations & Maintenance over the Shared Data Platform and Shared
Intelligence, with Decommission / Refresh proposals returning from
Operations & Maintenance to Portfolio Management and the Steering
Committee. It is settings-driven, with no mandatory programme layer,
notifications as one central unit, Report Center as the intelligence
center, and no PMO on mobile. It is kept in the repository for continuous
checking and documentation only; it never runs the system.

## Rules

- Every new container, component, API module folder, or external system is
  registered in `workspace.dsl` in the same pull request that adds it, and
  `pmis/tools/quality/structurizr/inventory.json` is regenerated in that
  same pull request (`npm run check:c4 -- --write` from
  `pmis/tools/quality`).
- The model describes the actual structure. Known deviations (for example
  duplicated engine folders, side notification paths, or a parallel tree in
  an open carrier) are tracked as numbered problems in the Master
  (C4-20261215-01..22) and are removed by fixing the code in its owning
  carrier, never by editing the model to hide them.
- Baselines in `inventory.json` only shrink. Never raise a baseline to make
  a run pass; fix the finding in its owning carrier or record it as a
  numbered problem with an owner.

## Generated diagrams in docs

`diagrams/` holds the generated exports of this model, committed in the
repository (ARCHPLAN-20261214-08): the five Mermaid views
(`structurizr-Context.mmd`, `structurizr-Containers.mmd`,
`structurizr-ApiComponents.mmd`, `structurizr-WebComponents.mmd`,
`structurizr-ConnectMobileComponents.mmd`) and the JSON export
(`workspace.json`). They are generated, never hand-edited: when
`workspace.dsl` changes, regenerate them in the same pull request with the
digest-pinned Structurizr image (the exact `export` commands are in the
`structurizr-c4` CI job) into `pmis/docs/architecture/c4/diagrams/`. CI
re-exports the model on every run and fails if the committed files differ
from the fresh export, so the diagrams in docs can never go stale silently.

## Checking

CI job `structurizr-c4` in `.github/workflows/quality-tools.yml` runs on
every pull request and push to `main` that touches the API, web, contract,
architecture docs, or quality tools:

1. `validate` and `export` (Mermaid and JSON) with the digest-pinned
   Structurizr image; the fresh export must match the committed
   `diagrams/` files byte for byte, and is also uploaded as the
   `structurizr-c4` artifact.
2. `node pmis/tools/quality/structurizr/check-drift.mjs`, which fails when
   the tree drifts from `inventory.json` (new or removed API module,
   changed structural counts, a new settings controller outside
   `settings/`, duplicated migration numbers above baseline) or when a
   ratchet count grows (raw SQL files, direct `fetch(` in web pages).

Run the drift check locally with no dependencies (Node only):

```bash
cd pmis/tools/quality
npm run check:c4
```

## Merged and full-system diagrams

Two diagrams are generated from this model and the component manifest, never
mixed: `../merged-system.md` (merged code on `main` only, the official
reference) and `../full-system.md` (merged + unmerged, every component
tagged merged or open with its carrier PR). The `architecture-diagrams`
workflow regenerates both and the relations-map foreign-key appendix on
every push to `main` (every merge) and fails on drift, including a
full-system tag that no longer matches its carrier's live state.
