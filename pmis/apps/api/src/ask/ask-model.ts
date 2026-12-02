import { z } from 'zod';

/**
 * N-140 "Ask" stage B (migration 3220, contract 0.15.3220): the local-model gateway. A free-form question goes to the
 * self-hosted endpoint named in `ask.features.model_endpoint` (operator-chosen, https only) with a compact description
 * of the governed semantic layer; the model answers with strict JSON: a filter tree of one list screen (validated
 * against the filter catalogue before anything runs) or an explicit "no reliable answer". The model never sees raw
 * schema SQL and never reaches the database: its output is data, validated like any client input, and executed as the
 * asking user through the existing scoped read paths.
 */
export const MODEL_SCREENS = ['sites'] as const;
export type ModelScreen = (typeof MODEL_SCREENS)[number];

export const generatedSchema = z
  .object({
    screen: z.enum(MODEL_SCREENS),
    filter: z.object({ op: z.enum(['and', 'or']), items: z.array(z.unknown()).min(1).max(10) }).strict(),
    note: z.string().max(300).optional(),
  })
  .strict();
export const noAnswerSchema = z.object({ none: z.literal(true), note: z.string().max(300).optional() }).strict();
export type GeneratedQuery = z.infer<typeof generatedSchema>;

const TIMEOUT_MS = 15_000;

/** The prompt body: the question plus the semantic layer the model may use (built-in catalogue fields of the screen). */
export function modelPayload(question: string, fields: { key: string; type: string; label_en: string }[]): Record<string, unknown> {
  return {
    task: 'gsdn_ask_query',
    instruction:
      'Answer with JSON only. Either {"none": true, "note": "why"} when the question has no reliable answer over these fields, ' +
      'or {"screen": "sites", "filter": {"op": "and", "items": [conditions]}, "note": "one short line"}: a filter tree of the listed ' +
      'fields only (condition: {"field", "operator", "value"}). Never invent fields, values or SQL.',
    question,
    screens: [{ key: 'sites', fields }],
  };
}

export type ModelReply = { kind: 'generated'; query: GeneratedQuery } | { kind: 'none'; note: string | null };

/** One https call. Throws on transport failure (the caller maps it to 503 ask_model_unavailable); a 2xx with a body that is not the contract's JSON throws SyntaxError. */
export async function callModel(endpoint: string, payload: Record<string, unknown>): Promise<ModelReply> {
  const res = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
  const raw: unknown = await res.json();
  const none = noAnswerSchema.safeParse(raw);
  if (none.success) return { kind: 'none', note: none.data.note ?? null };
  const gen = generatedSchema.safeParse(raw);
  if (gen.success) return { kind: 'generated', query: gen.data };
  throw new SyntaxError('the model answer is not the contract JSON');
}
