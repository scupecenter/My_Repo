import { AiGovernance52Controller } from './governance52.controller';
import { AiGovernance52Service } from './governance52.service';

/** The ai-governance52 wiring as two lists, spread into app.module.ts
 * beside AI_CONTROLLERS. Registered from this folder, not from ai/, so
 * the ai module does not import ai-governance52 (module import cycle
 * ratchet). */
export const AI_GOVERNANCE52_CONTROLLERS = [AiGovernance52Controller];
export const AI_GOVERNANCE52_PROVIDERS = [AiGovernance52Service];
