/**
 * The ai-design48 / ai-governance52 / ai-qal22 decision layer, declared
 * explicitly (wave 5b, item 32): these three surfaces are a governance
 * and deterministic-rules layer, not a model. Every decision point in
 * them is a pure rule over stored settings, scoped records and the
 * caller's grants (the *.dispatch decide functions); none of them calls
 * a model, a provider endpoint or AiService. Anything that genuinely
 * needs a model goes through the one AiService
 * (src/ai/ai.service.ts) behind its feature switches, caps and audit —
 * never through a decision point here. A surface that belongs to this
 * layer declares `governanceLayer: true` in its Design48SurfaceConfig,
 * and its surface payload carries this declaration verbatim so a
 * consumer can see, from the response itself, that no model decided.
 */
export const AI_GOVERNANCE_LAYER = {
  kind: 'deterministic-governance-rules',
  surfaces: ['ai-design48', 'ai-governance52', 'ai-qal22'],
  modelCalls: 'none',
  modelAccess: 'AiService (src/ai/ai.service.ts) only',
  decisionPoints: 'pure rules over settings, scoped records and grants',
  officialEffect: 'proposal or blocked/allowed gate only; never an automatic official write',
} as const;

export type AiGovernanceLayer = typeof AI_GOVERNANCE_LAYER;
