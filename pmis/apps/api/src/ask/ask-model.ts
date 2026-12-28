import { z } from 'zod';
import { redactSensitive } from './ai-interface';

/**
 * N-140 "Ask" stage B (migration 3220, contract 0.15.3220; unified 3240): the local-model tier's
 * prompt/parse shape. The model is reached ONLY through the AI system (the one AiInterface in
 * ai-interface.ts): Ask holds no model endpoint of its own, so provider, sealed key, egress lock,
 * DLP redaction, registry/routing governance and the ai_calls audit all apply. The model answers
 * with strict JSON: a filter tree of one list screen (validated against the filter catalogue before
 * anything runs) or an explicit "no reliable answer". INT-04: the dead
 * guardedHttps/callModel pair and its ASK_MODEL_HOST_ALLOWLIST env are deleted;
 * a private model host is opened only by a security.private_destinations row
 * of kind 'ai' through the AI system transport, never by an env allowlist.
 */
const MODEL_SCREENS = ['sites'] as const;

const generatedSchema = z
  .object({
    screen: z.enum(MODEL_SCREENS),
    filter: z.object({ op: z.enum(['and', 'or']), items: z.array(z.unknown()).min(1).max(10) }).strict(),
    note: z.string().max(300).optional(),
  })
  .strict();
const noAnswerSchema = z.object({ none: z.literal(true), note: z.string().max(300).optional() }).strict();
export type GeneratedQuery = z.infer<typeof generatedSchema>;

/** The prompt body: the question plus the semantic layer the model may use (built-in catalogue fields of the screen). */
export function modelPayload(question: string, fields: { key: string; type: string; label_en: string }[]): Record<string, unknown> {
  return {
    task: 'workspace_ask_query',
    instruction:
      'Answer with JSON only. Either {"none": true, "note": "why"} when the question has no reliable answer over these fields, ' +
      'or {"screen": "sites", "filter": {"op": "and", "items": [conditions]}, "note": "one short line"}: a filter tree of the listed ' +
      'fields only (condition: {"field", "operator", "value"}). Never invent fields, values or SQL.',
    question: redactSensitive(question),
    screens: [{ key: 'sites', fields }],
  };
}

export type ModelReply = { kind: 'generated'; query: GeneratedQuery } | { kind: 'none'; note: string | null };

/** Parse one model answer text (via AiInterface) into the strict contract JSON; throws SyntaxError otherwise. */
function contractReply(raw: unknown): ModelReply {
  const none = noAnswerSchema.safeParse(raw);
  if (none.success) return { kind: 'none', note: none.data.note ?? null };
  const gen = generatedSchema.safeParse(raw);
  if (gen.success) return { kind: 'generated', query: gen.data };
  throw new SyntaxError('the model answer is not the contract JSON');
}

export function parseModelReply(text: string): ModelReply {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/([^`\s])\s*```$/, '$1');
  return contractReply(JSON.parse(cleaned));
}
