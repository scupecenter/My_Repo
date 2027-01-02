import { AiQal22Controller } from './qal22.controller';
import { AiQal22Service } from './qal22.service';

/** The ai-qal22 wiring as two lists, spread into app.module.ts beside
 * AI_CONTROLLERS. Registered from this folder, not from ai/, so the ai
 * module does not import ai-qal22 (module import cycle ratchet). */
export const AI_QAL22_CONTROLLERS = [AiQal22Controller];
export const AI_QAL22_PROVIDERS = [AiQal22Service];
