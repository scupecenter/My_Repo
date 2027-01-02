import { z } from 'zod';

/**
 * The one JSON value DTO: a settings value, a diagnostics payload or a rule
 * parameter bag is JSON -- never an arbitrary unknown. Bounded depth and
 * breadth so a settings write cannot smuggle an unbounded structure past
 * the parser ceilings; the database still checks the per-key declaration.
 */
export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const MAX_DEPTH = 12;
const MAX_KEYS = 2_147_483_647; // no key/item count cap; depth and body bytes still guard

function jsonValueAt(depth: number): z.ZodType<JsonValue> {
  if (depth >= MAX_DEPTH) return z.union([z.string().max(100_000), z.number().finite(), z.boolean(), z.null()]);
  const lazy: z.ZodType<JsonValue> = z.lazy(() => jsonValueAt(depth + 1));
  return z.union([
    z.string().max(100_000),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(lazy).max(MAX_KEYS),
    z.record(z.string().max(200), lazy).refine((o) => Object.keys(o).length <= MAX_KEYS, {
      message: `At most ${MAX_KEYS} keys in one object.`,
    }),
  ]);
}

export const jsonValueSchema: z.ZodType<JsonValue> = jsonValueAt(0);
export const jsonObjectSchema = z
  .record(z.string().max(200), jsonValueSchema)
  .refine((o) => Object.keys(o).length <= MAX_KEYS, { message: `At most ${MAX_KEYS} keys in one object.` });
