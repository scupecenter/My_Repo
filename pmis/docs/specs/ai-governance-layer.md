# AI governance layer: ai-design48, ai-governance52, ai-qal22

These three surfaces are a **governance and deterministic-rules layer**,
not a model and not an AI engine.

- Every decision point in them is a pure rule over stored hierarchical
  settings, scoped records and the caller's grants (the `*.dispatch`
  decide functions, e.g. `gov52Decide`, `qal22Decide`). The same inputs
  always produce the same decision, and the decision is a proposal or a
  blocked/allowed gate — never an automatic official write.
- None of the three imports or calls `AiService`, a model, or a provider
  endpoint. That is enforced by `test/ai-governance-layer.test.ts`,
  which scans all three folders.
- Anything that genuinely needs a model goes through the one
  `AiService` (`pmis/apps/api/src/ai/ai.service.ts`) behind its feature
  switches, caps and audit. A governance decision point must never grow
  its own model call; it records the gate outcome and the model work, if
  any, happens through `AiService` under its own switch.

## Where it is declared in code

- `pmis/apps/api/src/ai-design48/governance-layer.ts` holds the one
  `AI_GOVERNANCE_LAYER` declaration.
- Each surface service of the three folders passes
  `governanceLayer: true` in its `Design48SurfaceConfig`
  (`surface.service.ts`); the automation surface, which keeps its own
  service, emits the same declaration directly.
- Every such surface payload therefore carries `decisionLayer` verbatim,
  so a consumer can see from the response itself that no model decided.
